-- ============================================================================
-- Migration: 202612170003_ayurvedic_knowledge_fts_and_hybrid.sql
-- Purpose:
--   Add generated FTS tsvector + GIN index on ayurvedic_knowledge_embeddings
--   (84k+ existing rows + NEWFiles) and provide hybrid_search_ayurvedic_knowledge()
--   with Hybrid RRF + FTS fallback + non-clinical noise exclusions.
--   Zero existing embeddings modified.
-- ============================================================================

SET LOCAL statement_timeout = '900000';

ALTER TABLE public.ayurvedic_knowledge_embeddings
    ADD COLUMN IF NOT EXISTS fts tsvector GENERATED ALWAYS AS (
        to_tsvector(
            'english',
            COALESCE(book, '') || ' ' ||
            COALESCE(category, '') || ' ' ||
            COALESCE(section, '') || ' ' ||
            COALESCE(text, '')
        )
    ) STORED;

CREATE INDEX IF NOT EXISTS idx_ake_fts_gin
    ON public.ayurvedic_knowledge_embeddings USING gin (fts);

CREATE INDEX IF NOT EXISTS idx_ake_newfiles_id
    ON public.ayurvedic_knowledge_embeddings (id)
    WHERE source = 'NEWFiles';

CREATE OR REPLACE FUNCTION public.search_ayurvedic_knowledge(
    query_embedding vector,
    match_threshold double precision DEFAULT 0.52,
    match_count     integer DEFAULT 12,
    filter_category text DEFAULT NULL,
    filter_book     text DEFAULT NULL
)
RETURNS TABLE(
    id         bigint,
    source     text,
    book       text,
    category   text,
    page       integer,
    section    text,
    text       text,
    keywords   text[],
    similarity double precision
)
LANGUAGE plpgsql
STABLE
SET search_path = public, extensions
AS $$
BEGIN
    PERFORM set_config('hnsw.ef_search', '100', true);
    RETURN QUERY
    SELECT ake.id, ake.source, ake.book, ake.category, ake.page, ake.section, ake.text, ake.keywords,
           (1 - ((ake.embedding::halfvec(768)) <=> (query_embedding::halfvec(768))))::float AS similarity
    FROM public.ayurvedic_knowledge_embeddings ake
    WHERE ake.embedding IS NOT NULL
      AND (filter_category IS NULL OR ake.category = filter_category)
      AND (filter_book IS NULL OR ake.book = filter_book)
      AND COALESCE(ake.source, '') NOT LIKE 'Excel: Arovia_AI_%'
      AND COALESCE(ake.source, '') NOT LIKE 'Desktop PDF: Arovia_AI_%'
      AND COALESCE(ake.source, '') NOT LIKE 'Desktop PDF: Healio.AI%'
      AND COALESCE(ake.source, '') <> 'Desktop PDF: Pitch Deck.pdf'
      AND COALESCE(ake.source, '') NOT ILIKE '%Veterinary%'
      AND (1 - ((ake.embedding::halfvec(768)) <=> (query_embedding::halfvec(768)))) > match_threshold
    ORDER BY (ake.embedding::halfvec(768)) <=> (query_embedding::halfvec(768))
    LIMIT match_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.hybrid_search_ayurvedic_knowledge(
    query_embedding vector DEFAULT NULL,
    query_text      text DEFAULT NULL,
    match_threshold double precision DEFAULT 0.52,
    match_count     integer DEFAULT 12,
    filter_category text DEFAULT NULL,
    filter_book     text DEFAULT NULL
)
RETURNS TABLE(
    id         bigint,
    source     text,
    book       text,
    category   text,
    page       integer,
    section    text,
    text       text,
    keywords   text[],
    similarity double precision
)
LANGUAGE plpgsql
STABLE
SET search_path = public, extensions
AS $$
DECLARE
    v_tsq tsquery := public.build_clinical_tsquery(query_text);
    v_broad_tsq tsquery;
    v_rows integer := 0;
BEGIN
    PERFORM set_config('hnsw.ef_search', '100', true);

    IF query_embedding IS NOT NULL AND v_tsq IS NOT NULL THEN
        RETURN QUERY
        WITH vec_hits AS (
            SELECT ake.id,
                   (1 - ((ake.embedding::halfvec(768)) <=> (query_embedding::halfvec(768))))::float AS vec_sim,
                   row_number() OVER (ORDER BY (ake.embedding::halfvec(768)) <=> (query_embedding::halfvec(768))) AS v_rank
            FROM public.ayurvedic_knowledge_embeddings ake
            WHERE ake.embedding IS NOT NULL
              AND (filter_category IS NULL OR ake.category = filter_category)
              AND (filter_book IS NULL OR ake.book = filter_book)
              AND COALESCE(ake.source, '') NOT LIKE 'Excel: Arovia_AI_%'
              AND COALESCE(ake.source, '') NOT LIKE 'Desktop PDF: Arovia_AI_%'
              AND COALESCE(ake.source, '') NOT LIKE 'Desktop PDF: Healio.AI%'
              AND COALESCE(ake.source, '') <> 'Desktop PDF: Pitch Deck.pdf'
              AND COALESCE(ake.source, '') NOT ILIKE '%Veterinary%'
              AND (1 - ((ake.embedding::halfvec(768)) <=> (query_embedding::halfvec(768)))) > LEAST(match_threshold, 0.45)
            ORDER BY (ake.embedding::halfvec(768)) <=> (query_embedding::halfvec(768))
            LIMIT GREATEST(match_count * 3, 30)
        ),
        fts_cand AS (
            SELECT ake.id, ake.fts
            FROM public.ayurvedic_knowledge_embeddings ake
            WHERE ake.fts @@ v_tsq
              AND (filter_category IS NULL OR ake.category = filter_category)
              AND (filter_book IS NULL OR ake.book = filter_book)
              AND COALESCE(ake.source, '') NOT LIKE 'Excel: Arovia_AI_%'
              AND COALESCE(ake.source, '') NOT LIKE 'Desktop PDF: Arovia_AI_%'
              AND COALESCE(ake.source, '') NOT LIKE 'Desktop PDF: Healio.AI%'
              AND COALESCE(ake.source, '') <> 'Desktop PDF: Pitch Deck.pdf'
              AND COALESCE(ake.source, '') NOT ILIKE '%Veterinary%'
            LIMIT 120
        ),
        fts_hits AS (
            SELECT fc.id,
                   ts_rank('{0.1, 0.2, 0.4, 1.0}', fc.fts, v_tsq)::float AS fts_score,
                   row_number() OVER (ORDER BY ts_rank('{0.1, 0.2, 0.4, 1.0}', fc.fts, v_tsq) DESC) AS f_rank
            FROM fts_cand fc
            ORDER BY fts_score DESC
            LIMIT GREATEST(match_count * 3, 30)
        ),
        combined AS (
            SELECT COALESCE(v.id, f.id) AS id,
                   COALESCE(1.0 / (40.0 + v.v_rank), 0.0) + COALESCE(1.0 / (40.0 + f.f_rank), 0.0) AS rrf,
                   GREATEST(
                       COALESCE(v.vec_sim, 0.0),
                       CASE WHEN f.fts_score IS NOT NULL THEN LEAST(0.84, 0.56 + f.fts_score * 0.25) ELSE 0.0 END
                   )::float AS similarity
            FROM vec_hits v
            FULL OUTER JOIN fts_hits f ON v.id = f.id
        )
        SELECT ake.id, ake.source, ake.book, ake.category, ake.page,
               ake.section, ake.text, ake.keywords, c.similarity
        FROM combined c
        JOIN public.ayurvedic_knowledge_embeddings ake ON ake.id = c.id
        ORDER BY c.rrf DESC, c.similarity DESC
        LIMIT match_count;
        RETURN;
    END IF;

    IF query_embedding IS NOT NULL THEN
        RETURN QUERY
        SELECT * FROM public.search_ayurvedic_knowledge(
            query_embedding, match_threshold, match_count, filter_category, filter_book
        );
        RETURN;
    END IF;

    IF v_tsq IS NOT NULL THEN
        RETURN QUERY
        WITH fts_cand AS (
            SELECT ake.id, ake.fts
            FROM public.ayurvedic_knowledge_embeddings ake
            WHERE ake.fts @@ v_tsq
              AND (filter_category IS NULL OR ake.category = filter_category)
              AND (filter_book IS NULL OR ake.book = filter_book)
              AND COALESCE(ake.source, '') NOT LIKE 'Excel: Arovia_AI_%'
              AND COALESCE(ake.source, '') NOT LIKE 'Desktop PDF: Arovia_AI_%'
              AND COALESCE(ake.source, '') NOT LIKE 'Desktop PDF: Healio.AI%'
              AND COALESCE(ake.source, '') <> 'Desktop PDF: Pitch Deck.pdf'
              AND COALESCE(ake.source, '') NOT ILIKE '%Veterinary%'
            LIMIT 120
        ),
        ranked AS (
            SELECT fc.id,
                   LEAST(0.88, 0.56 + ts_rank('{0.1, 0.2, 0.4, 1.0}', fc.fts, v_tsq) * 0.30)::float AS similarity
            FROM fts_cand fc
            ORDER BY similarity DESC, fc.id
            LIMIT match_count
        )
        SELECT ake.id, ake.source, ake.book, ake.category, ake.page,
               ake.section, ake.text, ake.keywords, r.similarity
        FROM ranked r
        JOIN public.ayurvedic_knowledge_embeddings ake ON ake.id = r.id
        ORDER BY r.similarity DESC, ake.id;

        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows > 0 THEN
            RETURN;
        END IF;

        v_broad_tsq := public.build_clinical_broad_tsquery(query_text);
        IF v_broad_tsq IS NOT NULL THEN
            RETURN QUERY
            WITH broad_cand AS (
                SELECT ake.id, ake.fts
                FROM public.ayurvedic_knowledge_embeddings ake
                WHERE ake.fts @@ v_broad_tsq
                  AND (filter_category IS NULL OR ake.category = filter_category)
                  AND (filter_book IS NULL OR ake.book = filter_book)
                  AND COALESCE(ake.source, '') NOT LIKE 'Excel: Arovia_AI_%'
                  AND COALESCE(ake.source, '') NOT LIKE 'Desktop PDF: Arovia_AI_%'
                  AND COALESCE(ake.source, '') NOT LIKE 'Desktop PDF: Healio.AI%'
                  AND COALESCE(ake.source, '') <> 'Desktop PDF: Pitch Deck.pdf'
                  AND COALESCE(ake.source, '') NOT ILIKE '%Veterinary%'
                LIMIT 120
            ),
            ranked_broad AS (
                SELECT bc.id,
                       LEAST(0.80, 0.52 + ts_rank('{0.1, 0.2, 0.4, 1.0}', bc.fts, v_broad_tsq) * 0.25)::float AS similarity
                FROM broad_cand bc
                ORDER BY similarity DESC, bc.id
                LIMIT match_count
            )
            SELECT ake.id, ake.source, ake.book, ake.category, ake.page,
                   ake.section, ake.text, ake.keywords, rb.similarity
            FROM ranked_broad rb
            JOIN public.ayurvedic_knowledge_embeddings ake ON ake.id = rb.id
            ORDER BY rb.similarity DESC, ake.id;
        END IF;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.insert_newfiles_batch(p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
SET statement_timeout = '90s'
AS $$
DECLARE
    v_inserted integer := 0;
BEGIN
    INSERT INTO public.ayurvedic_knowledge_embeddings (
        source, book, category, page, section, text, keywords, embedding
    )
    SELECT
        r.source,
        r.book,
        r.category,
        r.page,
        r.section,
        r.text,
        COALESCE(
            ARRAY(SELECT jsonb_array_elements_text(r.keywords)),
            ARRAY[]::text[]
        ),
        r.embedding::vector(768)
    FROM jsonb_to_recordset(p_rows) AS r(
        source    text,
        book      text,
        category  text,
        page      integer,
        section   text,
        text      text,
        keywords  jsonb,
        embedding text
    )
    WHERE NOT EXISTS (
        SELECT 1
        FROM public.ayurvedic_knowledge_embeddings e
        WHERE e.book = r.book
          AND e.page = r.page
          AND e.source = r.source
          AND e.text = r.text
    );

    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    RETURN v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.insert_newfiles_batch(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.insert_newfiles_batch(jsonb) TO service_role;
