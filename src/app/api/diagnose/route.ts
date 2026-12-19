// ── Vercel: allow up to 60 s for this Serverless Function ────────────────────
export const maxDuration = 60;

/**
 * /api/diagnose
 *
 * Enhanced diagnosis endpoint — v2 with full Bayesian + RAG + AI pipeline
 * and convergence-gated safety controls (CP10).
 *
 * Accepts:
 *   · symptoms          — UserSymptomData (required)
 *   · userProfile       — patient profile (optional)
 *   · primaryDiagnosis  — top-K candidates from client Bayesian engine (optional)
 *                          [{ condition, bayesianScore, matchedKeywords, mcmcStats }]
 *   · clinicalRuleAlerts — triggered clinical rule names (optional)
 *   · posteriorRedFlags — posterior-based escalation alerts from MCMC (optional)
 *   · ddiPromptSection  — Drug-Drug Interaction context from Stage 2.5 DDI filter (optional)
 *
 * Server-side pipeline:
 *   1. Multi-Query RAG    — embeds (symptoms + per-candidate condition names)
 *                           → retrieves unique Boericke chunks, ranked by similarity
 *   2. Enriched Prompt    — injects Bayesian priors + RAG context + convergence
 *                           warnings + posterior red flags into system prompt
 *   3. AI Inference       — Groq (primary) → Gemini (fallback)
 *   4. Response           — structured JSON + metadata
 */

import { NextResponse } from "next/server";
import { AI_PHASE_CONFIG, disableGeminiApiKey, getGeminiApiKeys, getGroqApiKey, getOpenRouterApiKey, getSupabaseAdmin } from "@/lib/ai/config";
import OpenAI from 'openai';
import { getJinaEmbedding, getParallelEmbeddings } from "@/lib/ai/jina";
import { buildRagCacheKey, getCachedRAG, setCachedRAG } from "@/lib/diagnosis/ragCache";
import { rateLimitCheck } from "@/lib/api/rateLimit";
import { validateOutputAgainstProfile } from "@/lib/safety/outputValidator";
import { buildEvidenceGraph, type BoerickeChunkInput, type AyurvedicChunkInput, type PdfChunkInput, type HomeRemedyChunkInput } from "@/lib/diagnosis/traceability";

// ─── System Prompt ────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are Arovia's Natural Language Formatter and Medical Educator.
The core mathematical MCMC engine has ALREADY diagnosed the patient. Your job is NOT to diagnose the patient. Your job is ONLY to act as a bridge—taking the mathematical output and formatting it into a comforting, easy-to-understand explanation for the patient, categorized strictly into two remedy domains: Home Remedies and Ayurvedic Remedies.

INSTRUCTIONS:
- DO NOT invent a new condition. Use the PRECISE condition provided in the prompt.
- Write a compassionate description of the diagnosis.
- Write a clear step-by-step reasoning trace (rationale) explaining to the user why the system chose this diagnosis based on their symptoms.
- Categorize remedies strictly into TWO categories:
  1. "indianHomeRemedies": Simple household remedies, kitchen nuskhe, dietary steps, and natural home preparation.
  2. "ayurvedicRemedies": Classical Ayurvedic herbal formulations, Dravyaguna herbs, Churna, Kwath, and therapeutic preparations.
- Respond ONLY with valid JSON that can be parsed by JSON.parse().

REQUIRED JSON FORMAT:
{
  "description": "String — brief, compassionate explanation of the diagnosis",
  "rationale": "String — step-by-step reasoning explaining why this matches their symptoms",
  "indianHomeRemedies": [
    { "remedy": "String — exact home remedy name", "preparation": "String — step-by-step preparation with quantities and frequency", "rationale": "String — why this helps the specific symptoms" }
  ],
  "ayurvedicRemedies": [
    { "remedy": "String — classical Ayurvedic herb or formulation name", "preparation": "String — dosage and usage instructions", "rationale": "String — Ayurvedic mechanism and doshic benefit" }
  ],
  "warnings": ["String — any red flags, cautions, or lifestyle advice"],
  "seekHelp": Boolean — true if they need an allopathic doctor urgently,
  "seekHelpReason": "String — if seekHelp is true, explain why (e.g., if posterior red flags were detected)"
}`;

// ─── Types ────────────────────────────────────────────────────────────────────

interface PrimaryDiagnosis {
    condition: string;
    bayesianScore: number;
    matchedKeywords: string[];
    structuredRemedies?: Array<{ name: string; description: string }>;
    featureContributions?: Array<{
        feature: string;
        status: 'present' | 'absent' | 'unknown';
        likelihoodRatio: number;
        logOddsImpact: number;
    }>;
    mcmcDiagnostics?: {
        rHat: number;
        effectiveSampleSize: number;
        converged: boolean;
        credibleInterval: { lower: number; upper: number; width: number };
        acceptanceRate: number;
        posteriorPredictiveP: number;
    };
}

interface _BoerickeChunk {
    remedy_name: string;
    chunk_text: string;
    similarity: number;
}

interface _AyurvedicChunk {
    book: string;
    category: string;
    section: string;
    text: string;
    similarity: number;
}

interface _PdfChunk {
    source_file: string;
    page_number?: number | null;
    chunk_text: string;
    similarity: number;
}

interface HomeRemedyChunk {
    ailment: string;
    ailment_hindi: string;
    remedy_name: string;
    remedy_name_hindi: string;
    chunk_text: string;
    symptoms_keywords: string[];
    similarity: number;
}

function providerErrorText(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;
    try {
        return JSON.stringify(error);
    } catch {
        return String(error);
    }
}

function isInvalidGeminiKeyBody(text: string): boolean {
    return /api key not valid|api_key_invalid|invalid api key/i.test(text);
}

// ─── RAG Helper ───────────────────────────────────────────────────────────────

/** Extended RAG result that includes raw chunks for evidence traceability */
interface RAGResultWithChunks {
    context: string;
    remediesFound: string[];
    rawBoerickeChunks: BoerickeChunkInput[];
    rawAyurvedicChunks: AyurvedicChunkInput[];
    rawPdfChunks: PdfChunkInput[];
    rawHomeRemedyChunks: HomeRemedyChunkInput[];
    cacheHit: boolean;
    activeProviders: ('jina' | 'gemini')[];
    totalQueries: number;
}

const EMPTY_RAG_RESULT: RAGResultWithChunks = {
    context: '',
    remediesFound: [],
    rawBoerickeChunks: [],
    rawAyurvedicChunks: [],
    rawPdfChunks: [],
    rawHomeRemedyChunks: [],
    cacheHit: false,
    activeProviders: [],
    totalQueries: 0,
};

/**
 * Multi-Query RAG: embeds multiple queries and fetches deduplicated Boericke chunks.
 * Falls back to single-query if multi-query fails.
 * Returns raw chunks alongside the context string for evidence traceability.
 */
async function fetchMultiQueryRAG(
    symptomText: string,
    primaryDiagnosis: PrimaryDiagnosis
): Promise<RAGResultWithChunks> {
    // Jina AI (768-dim) handles ALL knowledge base tables:
    //   boericke_embeddings, home_remedy_embeddings, ayurvedic_knowledge_embeddings
    // ayurvedic_knowledge_embeddings covers PlanetAyurveda classical texts +
    //   NewSources medical library (13 books) + WHO ICD-11 MMS 2024-01
    if (!process.env.JINA_API_KEY) {
        console.warn('[diagnose] JINA_API_KEY not set — RAG will be degraded');
    }

    // ── RAG Cache check ───────────────────────────────────────────────────────
    const cacheKey = buildRagCacheKey(primaryDiagnosis.condition || '', symptomText);
    const cached = getCachedRAG(cacheKey);
    if (cached) {
        console.log('[RAG] Cache hit — skipping embed + RPC cycle');
        return { ...cached, rawBoerickeChunks: [], rawAyurvedicChunks: [], rawPdfChunks: [], rawHomeRemedyChunks: [], cacheHit: true, activeProviders: [], totalQueries: 0 };
    }

    // Build query set: symptom text + condition-specific query
    const keywordHint = primaryDiagnosis.matchedKeywords?.slice(0, 3).join(" ") || "";
    const queries = [
        symptomText,
        `${primaryDiagnosis.condition} ${keywordHint} homeopathy remedy symptoms indications`.trim(),
    ];

    try {
        const supabase = getSupabaseAdmin(); // singleton — no per-request constructor cost

        const homeQuery = `${symptomText} ${primaryDiagnosis.condition}`.trim();

        // ── Fire BOTH providers in PARALLEL for all queries ───────────────────
        // Jina  → boericke_embeddings, home_remedy_embeddings  (768-dim)
        // Gemini → ayurvedic_knowledge_embeddings               (768-dim)
        // All N queries embed simultaneously across both providers.
        const [parallelResults, homeEmbResult] = await Promise.allSettled([
            Promise.all(queries.map(q => getParallelEmbeddings(q))),
            getJinaEmbedding(homeQuery),
        ]);

        const allParallel = parallelResults.status === 'fulfilled' ? parallelResults.value : [];
        const validJinaEmbeddings = allParallel.map(r => r.jina).filter((e): e is number[] => !!e && e.length > 0);
        const validGeminiEmbeddings = allParallel.map(r => r.gemini768).filter((e): e is number[] => !!e && e.length > 0);

        const validEmbeddings = validJinaEmbeddings.length > 0 ? validJinaEmbeddings : validGeminiEmbeddings;

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const db = supabase as any;

        // Unwrap home remedy embedding (Jina or Gemini fallback — nullable when FTS-only runs)
        const homeEmbedding = homeEmbResult.status === 'fulfilled' && homeEmbResult.value?.length
            ? homeEmbResult.value
            : validEmbeddings[0] || null;

        // ── Fan-out all Supabase Hybrid (Vector + GIN FTS) RPCs simultaneously ────────
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const rpcPromises: Promise<any>[] = [];
        queries.forEach((queryText, idx) => {
            const embedding = validEmbeddings[idx] || validEmbeddings[0] || null;
            rpcPromises.push(
                db.rpc("hybrid_match_boericke_embeddings", {
                    query_embedding: embedding,
                    query_text: queryText,
                    match_threshold: 0.58,
                    match_count: Math.ceil(AI_PHASE_CONFIG.rag.matchCountPerQuery / 2),
                }).then((res: { data: unknown }) => ({ type: 'boericke', data: res.data }))
            );
            rpcPromises.push(
                db.rpc("hybrid_match_ayurvedic_pdfs", {
                    query_embedding: embedding,
                    query_text: queryText,
                    match_threshold: 0.60,
                    match_count: Math.ceil(AI_PHASE_CONFIG.rag.matchCountPerQuery / 2),
                }).then((res: { data: unknown }) => ({ type: 'ayurvedic_pdfs', data: res.data }))
            );
            rpcPromises.push(
                Promise.race([
                    db.rpc("hybrid_search_ayurvedic_knowledge", {
                        query_embedding: embedding,
                        query_text: queryText,
                        match_threshold: 0.52,
                        match_count: Math.ceil(AI_PHASE_CONFIG.rag.matchCountPerQuery / 2),
                    }).then((res: { data: unknown }) => ({ type: 'ayurvedic', data: res.data })),
                    new Promise<{ type: string; data: null }>((resolve) =>
                        setTimeout(() => resolve({ type: 'ayurvedic', data: null }), 6_000)
                    ),
                ])
            );
        });

        // 3. Home Remedies Hybrid RPC (works via GIN FTS even if embedding is null)
        let homeRemedyContext = '';
        const homeRpcPromise: Promise<unknown> = db.rpc('hybrid_match_home_remedy_embeddings', {
            query_embedding: homeEmbedding,
            query_text: homeQuery,
            match_threshold: 0.55,
            match_count: 5,
        });

        // Await all Boericke/Ayurvedic RPCs + home remedy RPC concurrently
        const [rpcResults, homeRes] = await Promise.all([
            Promise.allSettled(rpcPromises),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (homeRpcPromise as Promise<any>).catch(() => null),
        ]);

        // Process home remedy result
        if (homeRes?.data?.length) {
            const homeChunks = homeRes.data as HomeRemedyChunk[];
            homeRemedyContext = '=== HOME REMEDIES (Traditional Nuskhe — from Supabase) ===\n\n' +
                homeChunks.map((c: HomeRemedyChunk, i: number) =>
                    `[H${i + 1}] Ailment: ${c.ailment}${c.ailment_hindi ? ` (${c.ailment_hindi})` : ''} — ${c.remedy_name}${c.remedy_name_hindi ? ` / ${c.remedy_name_hindi}` : ''} (relevance: ${((c.similarity ?? 0) * 100).toFixed(0)}%)\n${c.chunk_text}`
                ).join('\n\n');
        }

        // Deduplicate and re-rank
        const seenBoericke = new Set<string>();
        const seenAyurvedic = new Set<string>();
        const allBoerickeChunks: BoerickeChunkInput[] = [];
        const allAyurvedicChunks: AyurvedicChunkInput[] = [];
        const allPdfChunks: PdfChunkInput[] = [];

        for (const result of rpcResults) {
            if (result.status === "fulfilled" && result.value.data) {
                if (result.value.type === 'boericke') {
                    for (const chunk of result.value.data as BoerickeChunkInput[]) {
                        const key = `${chunk.remedy_name}::${chunk.chunk_text?.slice(0, 120)}`;
                        if (!seenBoericke.has(key)) {
                            seenBoericke.add(key);
                            allBoerickeChunks.push(chunk);
                        }
                    }
                } else if (result.value.type === 'ayurvedic') {
                    for (const chunk of result.value.data as AyurvedicChunkInput[]) {
                        const key = `${chunk.book}::${chunk.text?.slice(0, 120)}`;
                        if (!seenAyurvedic.has(key)) {
                            seenAyurvedic.add(key);
                            allAyurvedicChunks.push(chunk);
                        }
                    }
                } else if (result.value.type === 'ayurvedic_pdfs') {
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    for (const chunk of result.value.data as any[]) {
                        allPdfChunks.push({
                            source_file: chunk.source_file,
                            page_number: chunk.page_number,
                            chunk_text: chunk.chunk_text,
                            similarity: chunk.similarity
                        });
                        const key = `PDF::${chunk.source_file}::${chunk.chunk_text?.slice(0, 120)}`;
                        if (!seenAyurvedic.has(key)) {
                            seenAyurvedic.add(key);
                            allAyurvedicChunks.push({
                                book: chunk.source_file,
                                category: 'PDF Document',
                                section: `Page ${chunk.page_number || 'Unknown'}`,
                                text: chunk.chunk_text,
                                similarity: chunk.similarity
                            });
                        }
                    }
                }
            }
        }

        allBoerickeChunks.sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));
        allAyurvedicChunks.sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));
        
        const topBoericke = allBoerickeChunks.slice(0, Math.ceil(AI_PHASE_CONFIG.rag.maxTotalChunks / 2));
        const topAyurvedic = allAyurvedicChunks.slice(0, Math.ceil(AI_PHASE_CONFIG.rag.maxTotalChunks / 2));
        const rawHomeRemedyChunks: HomeRemedyChunkInput[] = (homeRes?.data && Array.isArray(homeRes.data)) ? (homeRes.data as HomeRemedyChunkInput[]) : [];
        
        const remediesFound = [...new Set(topBoericke.map((c) => c.remedy_name).filter(Boolean))];

        let context = '';
        
        if (topBoericke.length > 0) {
            context += '=== BOERICKE MATERIA MEDICA (retrieved via multi-query RAG) ===\n\n' +
                topBoericke.map((c, i) =>
                    `[B${i + 1}] Remedy: ${c.remedy_name} (relevance ${((c.similarity ?? 0) * 100).toFixed(0)}%)\n${c.chunk_text}`
                ).join('\n\n') + '\n\n';
        }
        
        if (topAyurvedic.length > 0) {
            // Separate WHO ICD-11 from medical/ayurvedic books for cleaner prompt context
            const icd11Chunks = topAyurvedic.filter(c => (c as unknown as { source?: string }).source === 'WHO ICD-11 MMS 2024-01' || c.section?.includes('ICD-11 CODE:'));
            const bookChunks = topAyurvedic.filter(c => !((c as unknown as { source?: string }).source === 'WHO ICD-11 MMS 2024-01' || c.section?.includes('ICD-11 CODE:')));

            if (bookChunks.length > 0) {
                context += '=== AYURVEDIC & MEDICAL KNOWLEDGE BASE (PlanetAyurveda + NewSources Medical Library) ===\n\n' +
                    bookChunks.map((c, i) =>
                        `[A${i + 1}] Source: ${(c as unknown as { source?: string }).source ?? c.book} / ${c.book} / ${c.section} (relevance ${((c.similarity ?? 0) * 100).toFixed(0)}%)\n${c.text}`
                    ).join('\n\n') + '\n\n';
            }
            if (icd11Chunks.length > 0) {
                context += '=== WHO ICD-11 DISEASE CLASSIFICATION (2024-01 Release) ===\n\n' +
                    icd11Chunks.map((c, i) =>
                        `[ICD${i + 1}] ${c.section} (relevance ${((c.similarity ?? 0) * 100).toFixed(0)}%)\n${c.text}`
                    ).join('\n\n') + '\n\n';
            }
        }

        if (homeRemedyContext) {
            context += homeRemedyContext;
        }

        const activeProviders: ('jina' | 'gemini')[] = ['jina'];
        if (validJinaEmbeddings.length > 0) activeProviders.push('jina');

        const result: RAGResultWithChunks = {
            context,
            remediesFound,
            rawBoerickeChunks: topBoericke,
            rawAyurvedicChunks: topAyurvedic,
            rawPdfChunks: allPdfChunks.slice(0, 5),
            rawHomeRemedyChunks,
            cacheHit: false,
            activeProviders,
            totalQueries: queries.length + 1,
        };
        setCachedRAG(cacheKey, { context, remediesFound }); // store basic result for future warm requests
        return result;
    } catch (err) {
        console.warn("[RAG] Multi-query failed, trying single-query fallback:", err);

        // ── Single-query fallback ──────────────────────────────────────────────
        try {
            const supabase = getSupabaseAdmin();

            // Fallback: single query using available embeddings or Postgres GIN FTS
            const { jina: jinaEmb, gemini768: geminiEmb } = await getParallelEmbeddings(symptomText);
            const activeEmb = jinaEmb || geminiEmb || null;

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const fdb = supabase as any;

            // Fan-out all Hybrid RPCs (works via GIN FTS even if activeEmb is null)
            const [boerickeRes, ayurvedicRes, homeRes, pdfRes] = await Promise.all([
                fdb.rpc("hybrid_match_boericke_embeddings", {
                    query_embedding: activeEmb,
                    query_text: symptomText,
                    match_threshold: 0.58,
                    match_count: 3,
                }),
                Promise.race([
                    fdb.rpc("hybrid_search_ayurvedic_knowledge", {
                        query_embedding: activeEmb,
                        query_text: symptomText,
                        match_threshold: 0.52,
                        match_count: 3,
                    }),
                    new Promise<{ data: null }>((r) => setTimeout(() => r({ data: null }), 5_000)),
                ]),
                fdb.rpc('hybrid_match_home_remedy_embeddings', {
                    query_embedding: activeEmb,
                    query_text: symptomText,
                    match_threshold: 0.55,
                    match_count: 4,
                }),
                fdb.rpc("hybrid_match_ayurvedic_pdfs", {
                    query_embedding: activeEmb,
                    query_text: symptomText,
                    match_threshold: 0.60,
                    match_count: 3,
                }),
            ]);

            const boerickeData = boerickeRes.data as BoerickeChunkInput[] | null;
            let ayurvedicData = ayurvedicRes.data as AyurvedicChunkInput[] | null;
            const pdfData = (pdfRes.data?.length ? pdfRes.data : []) as PdfChunkInput[];

            if (pdfRes.data?.length) {
                const mappedPdfs: AyurvedicChunkInput[] = (pdfRes.data as PdfChunkInput[]).map(chunk => ({
                    book: chunk.source_file,
                    category: 'PDF Document',
                    section: `Page ${chunk.page_number || 'Unknown'}`,
                    text: chunk.chunk_text,
                    similarity: chunk.similarity
                }));
                ayurvedicData = [...(ayurvedicData || []), ...mappedPdfs];
                ayurvedicData.sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));
                ayurvedicData = ayurvedicData.slice(0, 3);
            }

            if (!boerickeData?.length && !ayurvedicData?.length) return { ...EMPTY_RAG_RESULT };

            const remediesFound = [...new Set((boerickeData || []).map((c) => c.remedy_name))];

            let context = '';
            if (boerickeData?.length) {
                context += '=== BOERICKE MATERIA MEDICA ===\n\n' +
                    boerickeData.map((c) => `Remedy: ${c.remedy_name}\n${c.chunk_text}`).join('\n\n') + '\n\n';
            }
            if (ayurvedicData?.length) {
                context += '=== AYURVEDIC KNOWLEDGE BASE ===\n\n' +
                    ayurvedicData.map((c) => `Source: ${c.book} / ${c.section}\n${c.text}`).join('\n\n') + '\n\n';
            }
            const rawHomeData = (homeRes.data && Array.isArray(homeRes.data)) ? (homeRes.data as HomeRemedyChunkInput[]) : [];
            if (rawHomeData.length) {
                context += '=== HOME REMEDIES (Traditional Nuskhe) ===\n\n' +
                    rawHomeData.map((c: HomeRemedyChunkInput, i: number) =>
                        `[H${i + 1}] ${c.ailment} — ${c.remedy_name}\n${c.chunk_text}`
                    ).join('\n\n');
            }

            const activeProviders: ('jina' | 'gemini')[] = [];
            if (jinaEmb) activeProviders.push('jina');
            if (geminiEmb) activeProviders.push('gemini');

            const fallbackResult: RAGResultWithChunks = {
                context,
                remediesFound,
                rawBoerickeChunks: boerickeData || [],
                rawAyurvedicChunks: ayurvedicData || [],
                rawPdfChunks: pdfData,
                rawHomeRemedyChunks: rawHomeData,
                cacheHit: false,
                activeProviders,
                totalQueries: 1,
            };
            setCachedRAG(cacheKey, { context, remediesFound });
            return fallbackResult;
        } catch {
            return { ...EMPTY_RAG_RESULT };
        }
    }
}

// ─── POST Handler ─────────────────────────────────────────────────────────────

export async function POST(req: Request) {
    try {
        // ── Rate limit: 10 req / 60 s per IP ─────────────────────────────────────
        const limited = rateLimitCheck(req, 'diagnose', 10, 60_000);
        if (limited) return limited;

        // ── Auth guard ───────────────────────────────────────────────────────
        const authHeader = req.headers.get('authorization');
        if (!authHeader?.startsWith('Bearer ')) {
            return NextResponse.json({ error: 'Unauthorized — missing token' }, { status: 401 });
        }
        const token = authHeader.slice(7);
        const supabase = getSupabaseAdmin();
        const { data: { user }, error: authError } = await supabase.auth.getUser(token);
        if (authError || !user) {
            return NextResponse.json({ error: 'Unauthorized — invalid token' }, { status: 401 });
        }

        const body = await req.json();
        const {
            symptoms,
            userProfile,
            primaryDiagnosis = {} as PrimaryDiagnosis,
            clinicalRuleAlerts = [] as string[],
            posteriorRedFlags = [] as string[],
            _detectedLanguage = 'en' as 'en' | 'hi' | 'hinglish',
            ddiPromptSection = '' as string,
            blockedRemedies = [] as string[],
            pvDelta = null,
        } = body;

        if (!symptoms) {
            return NextResponse.json({ error: "Symptoms data is required" }, { status: 400 });
        }

        // ── 0. Authoritative Profile Fallback & P0-3 Safety Parameters ─────────────
        const userMeta = user.user_metadata || {};
        const mp = userMeta.medical_profile || {};
        const vitals = mp.vitals || {};
        const effectiveProfile = {
            ...userProfile,
            gender: userProfile?.gender || mp.gender || vitals.gender || userMeta.gender || null,
            age: userProfile?.age || mp.age || vitals.age || userMeta.age || null,
            blockedRemedies: Array.isArray(blockedRemedies) ? blockedRemedies : [],
        };

        // P0-8 Helper: PHI Redaction for external LLM inference
        const redactPHI = (text: string): string => {
            if (!text) return '';
            return text
                .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g, '[REDACTED EMAIL]')
                .replace(/\b(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g, '[REDACTED PHONE]')
                .replace(/\b\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g, '[REDACTED ID]')
                .replace(/(my name is|i am)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/gi, '$1 [REDACTED NAME]');
        };

        // ── 1. Multi-Query RAG ─────────────────────────────────────────────────
        const rawSymptomText = [
            ...(symptoms.location ?? []),
            symptoms.painType ?? "",
            symptoms.additionalNotes ?? "",
            symptoms.triggers ?? "",
            symptoms.duration ?? "",
        ]
            .filter(Boolean)
            .join(" ");

        // Redact any PHI present in free-text notes before external retrieval/prompt
        const symptomText = redactPHI(rawSymptomText);

        let ragContext = "";
        let ragRemediesFound: string[] = [];
        let ragResultWithChunks: RAGResultWithChunks = { ...EMPTY_RAG_RESULT };

        try {
            if (primaryDiagnosis.condition) {
                // Hard 7s cap on RAG so a slow DB (e.g. re-ingestion writes) never blocks AI
                const ragResult = await Promise.race([
                    fetchMultiQueryRAG(symptomText, primaryDiagnosis),
                    new Promise<RAGResultWithChunks>((resolve) =>
                        setTimeout(() => {
                            console.warn("[Diagnose] RAG timed out — proceeding without knowledge base");
                            resolve({ ...EMPTY_RAG_RESULT });
                        }, 7_000)
                    ),
                ]);
                ragResultWithChunks = ragResult;
                ragContext = ragResult.context;
                ragRemediesFound = ragResult.remediesFound;
            }
        } catch (e) {
            console.error("[Diagnose] RAG retrieval error:", e);
        }

        // ── 2. Build Enriched Prompt (Symphony Knowledge Fusion) ────────────────

        const bayesianSection = primaryDiagnosis.condition ?
            `=== BAYESIAN MCMC ENGINE OUTPUT (AUTHORITATIVE DIAGNOSIS) ===
The MCMC engine has mathematically diagnosed the patient with: ${primaryDiagnosis.condition}
Matched features: ${primaryDiagnosis.matchedKeywords?.join(", ") || "None"}
Posterior Confidence Score: ${primaryDiagnosis.bayesianScore}/100

CRITICAL: You are NOT allowed to change this diagnosis. Do not invent a different condition. You must weave this exact diagnosis into your response description and rationale.\n` : "";

        const structuredRemedySection = primaryDiagnosis.structuredRemedies?.length
            ? `=== STRUCTURED DATABASE REMEDIES (from conditions database) ===
${primaryDiagnosis.structuredRemedies.map((r: { name: string; description: string }, j: number) => `  ${j + 1}. ${r.name}: ${r.description}`).join("\n")}

Note: These are pre-verified remedies from the database. You MUST format and recommend at least one of these remedies as your primary recommendation.\n`
            : "";

        const clinicalSection = clinicalRuleAlerts.length > 0
            ? `=== CLINICAL DECISION RULE ALERTS ===
${clinicalRuleAlerts.map((r: string) => `  ⚠ ${r}`).join("\n")}\n`
            : "";

        const posteriorRedFlagSection = posteriorRedFlags.length > 0
            ? `=== ⚠ POSTERIOR-BASED RED FLAG ALERTS (from MCMC engine) ===
${posteriorRedFlags.map((f: string) => `  ${f}`).join("\n")}

CRITICAL: The MCMC engine detected non-trivial posterior probability for one or more life-threatening conditions.
Include appropriate warnings and set seekHelp=true.\n`
            : "";

        // DDI Safety Layer — injected by Stage 2.5 in the orchestrator.
        // This section tells the LLM exactly which remedies are blocked and why.
        // CRITICAL: LLM must NOT invent new interaction warnings beyond this section.
        const ddiSection = ddiPromptSection
            ? `${ddiPromptSection}\n\nCRITICAL SAFETY RULE: Do NOT add any drug interaction warnings that are not listed in the DDI CONTEXT above. Do NOT re-recommend any blocked remedies. Limit interaction messaging strictly to what the DDI layer has already determined.\n`
            : '';

        // Ayurvedic Personalization (Prakriti vs Vikriti Δ)
        const pvDeltaSection = pvDelta?.delta
            ? `=== PRAKRITI–VIKRITI Δ CONSTITUTIONAL PROFILE (AYURVEDIC PERSONALIZATION) ===
Prakriti (Birth Constitution): ${pvDelta.prakriti?.primaryDosha || 'balanced'}${pvDelta.prakriti?.secondaryDosha ? `-${pvDelta.prakriti.secondaryDosha}` : ''} (${pvDelta.prakriti?.assessmentSource || 'profile'})
Current Vikriti (Imbalance): ${pvDelta.vikriti?.primaryDosha || 'balanced'} (Severity: ${pvDelta.imbalanceSeverity || 'mild'})
Doshic Delta (Δ = Vikriti - Prakriti): Vata ${pvDelta.delta?.vata > 0 ? '+' : ''}${Math.round(pvDelta.delta?.vata || 0)}, Pitta ${pvDelta.delta?.pitta > 0 ? '+' : ''}${Math.round(pvDelta.delta?.pitta || 0)}, Kapha ${pvDelta.delta?.kapha > 0 ? '+' : ''}${Math.round(pvDelta.delta?.kapha || 0)}
Primary Doshic Deviation: ${pvDelta.delta?.primaryDeviation || 'none'} (${pvDelta.delta?.primaryDirection || 'excess'})
Top Δ-Matched Herbs: ${pvDelta.recommendedHerbs?.map((h: { name: string }) => h.name).join(', ') || 'General tridoshic'}
Constitutional Diet Guidance: Emphasize [${pvDelta.therapeuticGuidance?.dietEmphasis?.slice(0, 3).join(', ') || ''}], Avoid [${pvDelta.therapeuticGuidance?.dietAvoid?.slice(0, 3).join(', ') || ''}]
Personalized Lifestyle & Yoga: ${[...(pvDelta.therapeuticGuidance?.lifestyle?.slice(0, 2) || []), ...(pvDelta.therapeuticGuidance?.practices?.slice(0, 2) || [])].join(', ')}

CLINICAL INSTRUCTION: Personalize your Indian Home Remedies (indianHomeRemedies) and rationale to pacify the primary deviated dosha (${pvDelta.delta?.primaryDeviation || 'imbalance'}) while respecting the patient's underlying Prakriti.\n\n`
            : '';

        const userPrompt = `${bayesianSection}${structuredRemedySection}${clinicalSection}${posteriorRedFlagSection}${ddiSection}${pvDeltaSection}
=== PATIENT PRESENTATION ===

Symptoms:
${JSON.stringify(symptoms, null, 2)}

Patient Profile:
${JSON.stringify(effectiveProfile, null, 2)}

${ragContext}

Based on all of the above, generate the formatting JSON.`;

        // ── 3. AI Inference (Symphony Formatter) ──

        const topScore = primaryDiagnosis.bayesianScore || 0;
        const hasPosteriorRedFlags = posteriorRedFlags.length > 0;

        let dynamicTemperature = 0.2;
        if (hasPosteriorRedFlags) {
            dynamicTemperature = 0.1;
        } else if (topScore < 40) {
            dynamicTemperature = 0.3; // Let it explain uncertainty creatively
        }

        let aiResponseContent = "";
        let provider: string = AI_PHASE_CONFIG.primary;
        const start = performance.now();

        // Primary: OpenRouter (meta-llama/llama-3.3-70b-instruct) — hard 45s timeout via AbortController
        const primaryAbort = new AbortController();
        const primaryTimeout = setTimeout(() => primaryAbort.abort(), 45_000);

        try {
            const openRouterKey = getOpenRouterApiKey();
            const groqKey = getGroqApiKey();
            const activeKey = openRouterKey || groqKey;
            if (!activeKey) throw new Error("Missing OPENROUTER_API_KEY");

            const baseURL = openRouterKey ? AI_PHASE_CONFIG.endpoints.openrouter : AI_PHASE_CONFIG.endpoints.groq;
            const model = openRouterKey ? AI_PHASE_CONFIG.models.openrouter : AI_PHASE_CONFIG.models.groq;
            provider = openRouterKey ? 'openrouter' : 'groq';

            const llm = new OpenAI({
                baseURL,
                apiKey: activeKey,
                defaultHeaders: openRouterKey ? {
                    'HTTP-Referer': 'https://arovia.ai',
                    'X-Title': 'Arovia.ai Diagnostic Engine',
                } : undefined,
            });

            const completion = await llm.chat.completions.create(
                {
                    model,
                    messages: [
                        { role: "system", content: SYSTEM_PROMPT },
                        { role: "user", content: userPrompt },
                    ],
                    response_format: { type: "json_object" },
                    temperature: dynamicTemperature,
                },
                { signal: primaryAbort.signal }
            );

            aiResponseContent = completion.choices[0].message.content || "{}";
        } catch (llmError) {
            console.warn("[Diagnose] Primary LLM failed, falling back to Gemini:", llmError);
            provider = AI_PHASE_CONFIG.fallback;

            // Fallback: Gemini 2.5 Flash — use GEMINI_API_KEYS pool; hard 45 s timeout
            const geminiKeys = getGeminiApiKeys();
            if (geminiKeys.length === 0) throw new Error("Missing GEMINI_API_KEY");

            const geminiModels = [
                AI_PHASE_CONFIG.models.gemini,
                AI_PHASE_CONFIG.models.geminiLite,
            ];
            let geminiSucceeded = false;
            let lastGeminiError = "";

            for (const model of geminiModels) {
                for (const geminiKey of geminiKeys) {
                    const geminiAbort = new AbortController();
                    const geminiTimeout = setTimeout(() => geminiAbort.abort(), 45_000);

                    try {
                        const response = await fetch(
                            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
                            {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                    contents: [
                                        {
                                            role: "user",
                                            parts: [
                                                {
                                                    text:
                                                        "System Instructions:\n" +
                                                        SYSTEM_PROMPT +
                                                        "\n\n" +
                                                        userPrompt,
                                                },
                                            ],
                                        },
                                    ],
                                    generationConfig: {
                                        temperature: dynamicTemperature,
                                        responseMimeType: "application/json",
                                    },
                                }),
                                signal: geminiAbort.signal,
                            }
                        );

                        if (response.ok) {
                            const data = await response.json();
                            aiResponseContent = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
                            geminiSucceeded = true;
                            break;
                        }

                        const errorText = await response.text();
                        lastGeminiError = `${response.status} ${errorText.slice(0, 300)}`;
                        console.warn(`[Diagnose] Gemini ${model} failed: ${lastGeminiError}`);
                        if (response.status === 400 && isInvalidGeminiKeyBody(errorText)) {
                            disableGeminiApiKey(geminiKey);
                        }
                    } catch (error) {
                        lastGeminiError = providerErrorText(error).slice(0, 300);
                        console.warn(`[Diagnose] Gemini ${model} request failed: ${lastGeminiError}`);
                    } finally {
                        clearTimeout(geminiTimeout);
                    }
                }

                if (geminiSucceeded) break;
            }

            if (!geminiSucceeded) {
                throw new Error(`Gemini fallback failed: ${lastGeminiError || "no response"}`);
            }
        } finally {
            clearTimeout(primaryTimeout);
        }

        const latencyMs = Math.round(performance.now() - start);

        // ── 4. Parse & Return ──────────────────────────────────────────────────

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let jsonResult: Record<string, any> = {};
        try {
            jsonResult = JSON.parse(aiResponseContent);
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        } catch (parseError) {
            console.error("[Diagnose] AI returned invalid JSON:", aiResponseContent.slice(0, 500));
            return NextResponse.json(
                { error: "AI returned invalid JSON format" },
                { status: 500 }
            );
        }

        // CP8: If posterior red flags exist, force seekHelp
        if (hasPosteriorRedFlags && !jsonResult.seekHelp) {
            jsonResult.seekHelp = true;
            jsonResult.seekHelpReason = jsonResult.seekHelpReason ||
                "The statistical engine detected non-trivial probability for serious conditions. Professional evaluation is recommended.";
        }

        // Demographic Output Safety Validation (F9 — retry cap)
        // If the AI output contains inapplicable content (e.g. reproductive terms for
        // a male profile), attempt a single re-generation with an explicit safety
        // constraint prepended.  We cap to 1 retry to bound latency and LLM cost.
        let validation = validateOutputAgainstProfile(jsonResult, effectiveProfile);

        if (!validation.isValid && validation.fieldViolations?.length) {
            console.warn('[Diagnose] Validation failed — attempting 1 safety retry.', {
                violations: validation.fieldViolations.map((v) => v.field),
            });

            const violationHint = validation.fieldViolations
                .map((v) => `[${v.field}] contains "${v.term}"`)
                .join('; ');

            const safetyConstraint =
                `CRITICAL SAFETY CORRECTION:\n` +
                `Your previous response contained demographically inapplicable content: ${violationHint}.\n` +
                `The patient profile is: gender=${effectiveProfile?.gender ?? 'unknown'}, age=${effectiveProfile?.age ?? 'unknown'}.\n` +
                `Re-generate the JSON strictly omitting any terms or concepts that do not apply to this patient's demographics.\n` +
                `Do NOT include pregnancy, obstetric, or reproductive terms for a male or unknown-gender patient.\n\n`;

            let retryContent = '';
            try {
                const retryGroqKey = getGroqApiKey();
                if (retryGroqKey) {
                    const retryGroq = new OpenAI({
                        baseURL: AI_PHASE_CONFIG.endpoints.groq,
                        apiKey: retryGroqKey,
                    });
                    const retryAbort = new AbortController();
                    const retryTimeout = setTimeout(() => retryAbort.abort(), 30_000);
                    try {
                        const retryCompletion = await retryGroq.chat.completions.create(
                            {
                                model: AI_PHASE_CONFIG.models.groq,
                                messages: [
                                    { role: 'system', content: safetyConstraint + SYSTEM_PROMPT },
                                    { role: 'user', content: userPrompt },
                                ],
                                response_format: { type: 'json_object' },
                                temperature: 0.1, // Lower temperature for constrained retry
                            },
                            { signal: retryAbort.signal }
                        );
                        retryContent = retryCompletion.choices[0].message.content || '';
                    } finally {
                        clearTimeout(retryTimeout);
                    }
                }
            } catch (retryErr) {
                console.warn('[Diagnose] Safety retry failed — falling back to sanitized output:', retryErr);
            }

            if (retryContent) {
                try {
                    const retryJson = JSON.parse(retryContent);
                    const retryValidation = validateOutputAgainstProfile(retryJson, effectiveProfile);
                    if (retryValidation.isValid) {
                        console.log('[Diagnose] Safety retry succeeded — violations resolved.');
                        jsonResult = retryJson;
                        validation = retryValidation;
                    } else {
                        // Retry still has violations — fall back to sanitised original
                        console.warn('[Diagnose] Safety retry still has violations — using sanitised fallback.');
                        jsonResult = retryValidation.sanitizedJson ?? validation.sanitizedJson ?? jsonResult;
                        validation = retryValidation;
                    }
                } catch {
                    // Retry JSON invalid — use sanitised original
                    jsonResult = validation.sanitizedJson ?? jsonResult;
                }
            } else {
                // No retry content — apply sanitization
                jsonResult = validation.sanitizedJson ?? jsonResult;
            }
        } else if (!validation.isValid && validation.sanitizedJson) {
            console.warn('[Diagnose] Sanitized output for demographic compliance:', validation.violations);
            jsonResult = validation.sanitizedJson;
        }
        // P0-9 Audit Log Recording
        try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            await (supabase as any).from('audit_logs').insert({
                user_id: user.id,
                event_type: 'diagnostic_run',
                input_summary: {
                    symptomCount: (symptoms.location?.length || 0) + (symptoms.painType ? 1 : 0),
                    primaryCondition: primaryDiagnosis.condition || null,
                    bayesianScore: primaryDiagnosis.bayesianScore || 0,
                    provider,
                },
                decision_output: jsonResult,
                bayesian_scores: {
                    score: primaryDiagnosis.bayesianScore || 0,
                    condition: primaryDiagnosis.condition || null,
                },
                ddi_blocked: effectiveProfile.blockedRemedies,
            });
        } catch (auditErr) {
            console.error('[Diagnose] Audit log record failed (non-fatal):', auditErr);
        }

        // ── 5. Construct Evidence Traceability Graph ──────────────────────────
        let evidenceGraph = null;
        try {
            evidenceGraph = buildEvidenceGraph({
                symptoms: {
                    locations: symptoms.location ?? [],
                    painType: symptoms.painType ?? null,
                    triggers: symptoms.triggers ?? null,
                    duration: symptoms.duration ?? null,
                    additionalNotes: symptoms.additionalNotes ?? null,
                    sanitizedSymptomText: symptomText,
                },
                bayesian: {
                    conditionId: primaryDiagnosis.condition,
                    conditionName: primaryDiagnosis.condition || 'Unknown Condition',
                    bayesianScore: primaryDiagnosis.bayesianScore || 0,
                    matchedKeywords: primaryDiagnosis.matchedKeywords || [],
                    clinicalRuleAlerts,
                    posteriorRedFlags,
                    featureContributions: primaryDiagnosis.featureContributions,
                    mcmcDiagnostics: primaryDiagnosis.mcmcDiagnostics,
                },
                boerickeChunks: ragResultWithChunks.rawBoerickeChunks,
                ayurvedicChunks: ragResultWithChunks.rawAyurvedicChunks,
                pdfChunks: ragResultWithChunks.rawPdfChunks,
                homeRemedyChunks: ragResultWithChunks.rawHomeRemedyChunks,
                aiRemedies: jsonResult.remedies || [],
                aiHomeRemedies: jsonResult.indianHomeRemedies || [],
                provider,
                latencyMs,
                cacheHit: ragResultWithChunks.cacheHit,
                activeProviders: ragResultWithChunks.activeProviders,
                totalQueries: ragResultWithChunks.totalQueries,
            });
        } catch (graphErr) {
            console.error('[Diagnose] Evidence graph construction failed (non-fatal):', graphErr);
        }

        return NextResponse.json({
            diagnosis: jsonResult,
            evidenceGraph,
            pvDelta,
            meta: {
                provider,
                latencyMs,
                ragApplied: ragContext.length > 0,
                ragRemediesFound,
                ragChunks: ragContext.length > 0 ? (ragContext.match(/\[\d+\]/g)?.length ?? 1) : 0,
                clinicalRuleAlertsUsed: clinicalRuleAlerts.length,
                posteriorRedFlagsCount: posteriorRedFlags.length,
                dynamicTemperature,
                hasEvidenceGraph: evidenceGraph !== null,
                totalCitations: evidenceGraph?.ragCitations?.length ?? 0,
                pvDeltaApplied: pvDelta !== null,
            },
        });
    } catch (error) {
        console.error("[Diagnose] Unhandled error:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
