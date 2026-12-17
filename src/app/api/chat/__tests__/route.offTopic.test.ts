import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { classifyAroviaIntent, creditActionForTurn } from '@/lib/chat/intentClassifier';

const rpcSpy = vi.fn();
const llmInsertSpy = vi.fn();
const reserveCreditsSpy = vi.fn();
const captureCreditsSpy = vi.fn();
const releaseCreditsSpy = vi.fn();
const getParallelEmbeddingsSpy = vi.fn();
const fetchSpy = vi.fn();

vi.mock('@/lib/api/rateLimit', () => ({
    rateLimitCheck: vi.fn(() => null),
}));

vi.mock('@supabase/supabase-js', () => ({
    createClient: vi.fn(() => ({
        auth: {
            getUser: vi.fn(async () => ({
                data: { user: { id: 'user-offtopic-test' } },
                error: null,
            })),
        },
    })),
}));

vi.mock('@/lib/ai/config', async () => {
    const actual = await vi.importActual<typeof import('@/lib/ai/config')>('@/lib/ai/config');
    return {
        ...actual,
        getGroqApiKeys: vi.fn(() => ['gsk_test_key_123456']),
        getGeminiApiKeys: vi.fn(() => []),
        getSupabaseAdmin: vi.fn(() => ({
            rpc: rpcSpy,
            from: vi.fn((table: string) => {
                if (table === 'llm_requests') {
                    return { insert: llmInsertSpy };
                }
                return {
                    select: vi.fn(() => ({
                        eq: vi.fn(() => ({
                            order: vi.fn(() => ({
                                limit: vi.fn(async () => ({ data: [], error: null })),
                            })),
                            eq: vi.fn(() => ({
                                single: vi.fn(async () => ({ data: null, error: null })),
                            })),
                        })),
                    })),
                };
            }),
            auth: {
                admin: {
                    getUserById: vi.fn(async () => ({
                        data: { user: { user_metadata: {} } },
                        error: null,
                    })),
                },
            },
        })),
    };
});

vi.mock('@/lib/credits/server', () => ({
    reserveCredits: (...args: unknown[]) => reserveCreditsSpy(...args),
    captureCredits: (...args: unknown[]) => captureCreditsSpy(...args),
    releaseCredits: (...args: unknown[]) => releaseCreditsSpy(...args),
}));

vi.mock('@/lib/ai/jina', () => ({
    getParallelEmbeddings: (...args: unknown[]) => getParallelEmbeddingsSpy(...args),
}));

vi.mock('@/lib/chat/memoryService', () => ({
    getExactSafetyFacts: vi.fn(async () => []),
}));

function buildChatRequest(messages: Array<{ role: string; content: string }>): NextRequest {
    return new NextRequest('http://localhost:3000/api/chat', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer test-jwt-offtopic',
        },
        body: JSON.stringify({ messages }),
    });
}

describe('/api/chat off-topic turn counting, RAG gate, and 0-credit rule', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal('fetch', fetchSpy);

        rpcSpy.mockImplementation(async (fnName: string) => {
            if (fnName === 'increment_chat_count') {
                return { data: { allowed: true }, error: null };
            }
            return { data: [], error: null };
        });
        llmInsertSpy.mockResolvedValue({ error: null });
        reserveCreditsSpy.mockResolvedValue({ success: true, reservation_id: 'res-test-1' });
        captureCreditsSpy.mockResolvedValue({ success: true });
        releaseCreditsSpy.mockResolvedValue({ success: true });
        getParallelEmbeddingsSpy.mockResolvedValue({ jina: [0.1, 0.2] });
        fetchSpy.mockResolvedValue({
            ok: true,
            json: async () => ({
                choices: [{ message: { content: 'Test response' }, finish_reason: 'stop' }],
            }),
        });
    });

    it('returns "none" (0 credits) from creditActionForTurn for out_of_scope turns', () => {
        const offTopicIntent = classifyAroviaIntent('what is 3*3');
        expect(offTopicIntent.intent).toBe('out_of_scope');
        expect(creditActionForTurn(offTopicIntent, 0, false, false)).toBe('none');
        expect(creditActionForTurn(offTopicIntent, 2, true, true)).toBe('none');
    });

    it('charges 0 credits and skips increment_chat_count on Turn-1 out_of_scope ("what is 3*3")', async () => {
        const { POST } = await import('../route');
        const res = await POST(buildChatRequest([{ role: 'user', content: 'what is 3*3' }]));
        expect(res.status).toBe(200);

        const incrementCalls = rpcSpy.mock.calls.filter(([fn]) => fn === 'increment_chat_count');
        expect(incrementCalls).toHaveLength(0);
        expect(reserveCreditsSpy).not.toHaveBeenCalled();
        expect(captureCreditsSpy).not.toHaveBeenCalled();
        expect(getParallelEmbeddingsSpy).not.toHaveBeenCalled();
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('does NOT open the RAG gate or charge 3 credits on a second off-topic turn', async () => {
        const { POST } = await import('../route');
        const res = await POST(
            buildChatRequest([
                { role: 'user', content: 'what is 3*3' },
                { role: 'assistant', content: 'I can help with health and wellness questions only.' },
                { role: 'user', content: 'capital of France' },
            ])
        );
        expect(res.status).toBe(200);

        const incrementCalls = rpcSpy.mock.calls.filter(([fn]) => fn === 'increment_chat_count');
        expect(incrementCalls).toHaveLength(0);
        expect(reserveCreditsSpy).not.toHaveBeenCalled();
        expect(getParallelEmbeddingsSpy).not.toHaveBeenCalled();
        const ragRpcCalls = rpcSpy.mock.calls.filter(([fn]) => String(fn).startsWith('hybrid_'));
        expect(ragRpcCalls).toHaveLength(0);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('counts only clinical turns so the first symptom message after two off-topic turns stays Turn 1 (standard_chat, no RAG)', async () => {
        const { POST } = await import('../route');
        const res = await POST(
            buildChatRequest([
                { role: 'user', content: 'what is 3*3' },
                { role: 'assistant', content: 'I can help with health and wellness questions only.' },
                { role: 'user', content: 'capital of France' },
                { role: 'assistant', content: 'I can help with health and wellness questions only.' },
                { role: 'user', content: 'i have a fever' },
            ])
        );
        expect(res.status).toBe(200);

        const incrementCalls = rpcSpy.mock.calls.filter(([fn]) => fn === 'increment_chat_count');
        expect(incrementCalls).toHaveLength(1);
        expect(reserveCreditsSpy).toHaveBeenCalledWith('user-offtopic-test', 'standard_chat');
        expect(captureCreditsSpy).toHaveBeenCalledWith('res-test-1');
        expect(getParallelEmbeddingsSpy).not.toHaveBeenCalled();

        const groqBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body ?? '{}'));
        expect(groqBody.model).toBe('qwen/qwen3.8-27b');
    });

    it('excludes prior off-topic user messages from the RAG query once the second clinical turn opens RAG', async () => {
        const { POST } = await import('../route');
        const res = await POST(
            buildChatRequest([
                { role: 'user', content: 'what is 3*3' },
                { role: 'assistant', content: 'I can help with health and wellness questions only.' },
                { role: 'user', content: 'i have a fever' },
                { role: 'assistant', content: 'How long have you had the fever?' },
                { role: 'user', content: 'since 2 days' },
            ])
        );
        expect(res.status).toBe(200);

        expect(reserveCreditsSpy).toHaveBeenCalledWith('user-offtopic-test', 'rag_query');
        expect(getParallelEmbeddingsSpy).toHaveBeenCalledTimes(1);
        const [ragQuery] = getParallelEmbeddingsSpy.mock.calls[0] as [string];
        expect(ragQuery).not.toContain('3*3');
        expect(ragQuery.toLowerCase()).toContain('fever');
    });

    it('skips increment_chat_count and credit holds on Turn-1 greeting clarification', async () => {
        const { POST } = await import('../route');
        const res = await POST(buildChatRequest([{ role: 'user', content: 'hi' }]));
        expect(res.status).toBe(200);

        const incrementCalls = rpcSpy.mock.calls.filter(([fn]) => fn === 'increment_chat_count');
        expect(incrementCalls).toHaveLength(0);
        expect(reserveCreditsSpy).not.toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('keeps an off-topic follow-up turn at 0 credits and RAG closed even after two prior clinical turns', async () => {
        const { POST } = await import('../route');
        const res = await POST(
            buildChatRequest([
                { role: 'user', content: 'i have a fever' },
                { role: 'assistant', content: 'How long have you had the fever?' },
                { role: 'user', content: 'since 2 days' },
                { role: 'assistant', content: 'How high is your temperature?' },
                { role: 'user', content: 'what is 3*3' },
            ])
        );
        expect(res.status).toBe(200);

        const incrementCalls = rpcSpy.mock.calls.filter(([fn]) => fn === 'increment_chat_count');
        expect(incrementCalls).toHaveLength(0);
        expect(reserveCreditsSpy).not.toHaveBeenCalled();
        expect(getParallelEmbeddingsSpy).not.toHaveBeenCalled();
    });
});
