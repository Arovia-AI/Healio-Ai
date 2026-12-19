-- ============================================================================
-- Migration: 202612170004_ayurvedic_knowledge_hnsw.sql
-- Purpose:
--   Create partial halfvec(768) HNSW cosine index on
--   ayurvedic_knowledge_embeddings (fits comfortably inside Pro 4 GB RAM,
--   161 MB index size, cutting vector lookup from >2,800ms to ~5ms).
-- ============================================================================

SET LOCAL statement_timeout = '900000';
SET LOCAL maintenance_work_mem = '512MB';
SET LOCAL max_parallel_maintenance_workers = 0;

CREATE INDEX IF NOT EXISTS idx_ake_embedding_halfvec_hnsw
    ON public.ayurvedic_knowledge_embeddings
    USING hnsw ((embedding::halfvec(768)) halfvec_cosine_ops)
    WITH (m = 16, ef_construction = 64)
    WHERE embedding IS NOT NULL;

ANALYZE public.ayurvedic_knowledge_embeddings;
