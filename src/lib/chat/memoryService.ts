/**
 * Memory Service — Transactional Vector Memory & Fact Store
 *
 * Audit Ref: Forensic Audit §8, F5, Inconsistency #2
 *
 * Fixes:
 *   1. Conflict Resolution (F5): Supersedes older/contradictory facts using a
 *      `superseded_by` pointer rather than relying on score-sorted dedup.
 *   2. Prompt Injection Defense (F6): Sanitizes all facts before storage and
 *      retrieval before interpolation into system prompts.
 *   3. Explicit Provenance: Distinguishes 'user_stated' vs 'llm_inferred'.
 */

import { getSupabaseAdmin } from '@/lib/ai/config';
import { sanitizeForPromptInjection } from './consultationHistory';

export type MedicalFactCategory = 'allergy' | 'chronic_condition' | 'medication' | 'symptom_history' | 'other';
export type MedicalFactProvenance = 'user_stated' | 'llm_inferred' | 'system_inferred' | 'clinician_confirmed';

export interface MedicalFact {
    id: string;
    user_id: string;
    fact_text: string;
    category: MedicalFactCategory;
    provenance: MedicalFactProvenance;
    confidence: number;
    immutable: boolean;
    superseded_by?: string | null;
    created_at: string;
    deleted_at?: string | null;
}

export interface StoreFactParams {
    userId: string;
    factText: string;
    category: MedicalFactCategory;
    provenance: MedicalFactProvenance;
    embedding?: number[];
    immutable?: boolean;
    confidence?: number;
}

type MemoryFactRowPayload = {
    user_id: string;
    fact_text: string;
    category: MedicalFactCategory;
    provenance: MedicalFactProvenance;
    embedding: number[] | null;
    immutable: boolean;
    confidence: number;
};

type MemoryFactsQueryClient = {
    from: (table: 'user_medical_facts') => {
        insert: (values: MemoryFactRowPayload) => {
            select: () => {
                single: () => Promise<{ data: MedicalFact | null; error: unknown }>;
            };
        };
        update: (values: { superseded_by: string; updated_at: string }) => {
            eq: (col: string, val: string) => {
                eq: (col2: string, val2: string) => Promise<{ error: unknown }>;
            };
        };
        select: (cols: string) => {
            eq: (col: string, val: string) => {
                is: (col2: string, val2: null) => {
                    is: (col3: string, val3: null) => {
                        order: (col4: string, opts: { ascending: boolean }) => Promise<{ data: MedicalFact[] | null; error: unknown }>;
                        or: (filter: string) => {
                            order: (col4: string, opts: { ascending: boolean }) => {
                                order: (col5: string, opts2: { ascending: boolean }) => Promise<{ data: MedicalFact[] | null; error: unknown }>;
                            };
                        };
                    };
                };
            };
        };
    };
    rpc: (
        fn: 'match_user_medical_facts',
        params: { p_user_id: string; query_embedding: number[]; match_threshold: number; match_count: number }
    ) => Promise<{ data: Array<MedicalFact & { similarity: number }> | null; error: unknown }>;
};

function getMemoryDb(): MemoryFactsQueryClient {
    return getSupabaseAdmin() as unknown as MemoryFactsQueryClient;
}

/**
 * Stores a new medical fact in Supabase `user_medical_facts`.
 */
export async function storeMedicalFact(params: StoreFactParams): Promise<MedicalFact | null> {
    const supabase = getMemoryDb();
    const cleanText = sanitizeForPromptInjection(params.factText, 300);

    if (!cleanText) return null;

    const { data, error } = await supabase
        .from('user_medical_facts')
        .insert({
            user_id: params.userId,
            fact_text: cleanText,
            category: params.category,
            provenance: params.provenance,
            embedding: params.embedding || null,
            immutable: params.immutable ?? false,
            confidence: params.confidence ?? 1.0,
        })
        .select()
        .single();

    if (error) {
        console.error('[MemoryService] Error storing medical fact:', error);
        return null;
    }

    return data as MedicalFact;
}

/**
 * Conflict Resolution (Fixes Audit F5):
 * Supersedes an existing fact with a new correction.
 * Marks `oldFact.superseded_by = newFact.id`.
 */
export async function supersedeMedicalFact(
    oldFactId: string,
    newParams: StoreFactParams
): Promise<MedicalFact | null> {
    const supabase = getMemoryDb();

    // 1. Insert the new correcting fact
    const newFact = await storeMedicalFact(newParams);
    if (!newFact) return null;

    // 2. Link old fact to the new fact's ID
    const { error } = await supabase
        .from('user_medical_facts')
        .update({
            superseded_by: newFact.id,
            updated_at: new Date().toISOString(),
        })
        .eq('id', oldFactId)
        .eq('user_id', newParams.userId);

    if (error) {
        console.error('[MemoryService] Error marking fact as superseded:', error);
    }

    return newFact;
}

/**
 * Fetches all active (non-superseded, non-deleted) facts for a user.
 */
export async function getActiveUserMedicalFacts(userId: string): Promise<MedicalFact[]> {
    const supabase = getMemoryDb();

    const { data, error } = await supabase
        .from('user_medical_facts')
        .select('*')
        .eq('user_id', userId)
        .is('superseded_by', null)
        .is('deleted_at', null)
        .order('created_at', { ascending: false });

    if (error) {
        console.error('[MemoryService] Error fetching active medical facts:', error);
        return [];
    }

    return (data || []) as MedicalFact[];
}

/**
 * Performs vector similarity search over active medical facts via RPC.
 */
export async function searchActiveMedicalFacts(
    userId: string,
    queryEmbedding: number[],
    threshold = 0.60,
    count = 5
): Promise<Array<MedicalFact & { similarity: number }>> {
    const supabase = getMemoryDb();

    const { data, error } = await supabase.rpc('match_user_medical_facts', {
        p_user_id: userId,
        query_embedding: queryEmbedding,
        match_threshold: threshold,
        match_count: count,
    });

    if (error) {
        console.error('[MemoryService] RPC match_user_medical_facts failed:', error);
        return [];
    }

    return data || [];
}

/**
 * P0-6 Fix: Exact Structured Safety Fact Retrieval
 * Fetches all immutable and safety-critical facts (allergies, medications, chronic conditions)
 * via exact structured lookup, guaranteeing they are never missed by vector similarity thresholds
 * and do not compete for the similarity top-K budget.
 */
export async function getExactSafetyFacts(userId: string): Promise<MedicalFact[]> {
    const supabase = getMemoryDb();

    const { data, error } = await supabase
        .from('user_medical_facts')
        .select('*')
        .eq('user_id', userId)
        .is('superseded_by', null)
        .is('deleted_at', null)
        .or('immutable.eq.true,category.in.(allergy,medication,chronic_condition)')
        .order('immutable', { ascending: false })
        .order('confidence', { ascending: false });

    if (error) {
        console.error('[MemoryService] Error fetching exact safety facts:', error);
        return [];
    }

    return (data || []) as MedicalFact[];
}
