-- ============================================================================
-- Migration: 202612170002_small_rag_fts_hnsw_and_rpcs.sql
-- Purpose:
--   Add FTS + GIN + partial HNSW indexes on boericke_embeddings,
--   home_remedy_embeddings, clinical_cases, conditions, and ayurvedic_pdf_embeddings,
--   plus clinical tsquery builders and hybrid RRF + FTS fallback RPCs.
--   Zero existing embeddings modified.
-- ============================================================================

SET LOCAL statement_timeout = '300000';
SET LOCAL maintenance_work_mem = '192MB';
SET LOCAL max_parallel_maintenance_workers = 0;

CREATE INDEX IF NOT EXISTS idx_conditions_embedding_hnsw
    ON public.conditions USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64)
    WHERE embedding IS NOT NULL;

ALTER TABLE public.boericke_embeddings
    ADD COLUMN IF NOT EXISTS fts tsvector GENERATED ALWAYS AS (
        to_tsvector(
            'english',
            COALESCE(remedy_name, '') || ' ' ||
            COALESCE(chunk_text, '')
        )
    ) STORED;

CREATE INDEX IF NOT EXISTS idx_boericke_fts_gin
    ON public.boericke_embeddings USING gin (fts);
CREATE INDEX IF NOT EXISTS idx_boericke_embedding_hnsw
    ON public.boericke_embeddings USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64)
    WHERE embedding IS NOT NULL;

ALTER TABLE public.home_remedy_embeddings
    ADD COLUMN IF NOT EXISTS fts tsvector GENERATED ALWAYS AS (
        to_tsvector(
            'english',
            COALESCE(remedy_name, '') || ' ' ||
            COALESCE(ailment, '') || ' ' ||
            COALESCE(chunk_text, '')
        )
    ) STORED;

CREATE INDEX IF NOT EXISTS idx_hre_fts_gin
    ON public.home_remedy_embeddings USING gin (fts);
CREATE INDEX IF NOT EXISTS idx_hre_embedding_hnsw
    ON public.home_remedy_embeddings USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64)
    WHERE embedding IS NOT NULL;

ALTER TABLE public.clinical_cases
    ADD COLUMN IF NOT EXISTS fts tsvector GENERATED ALWAYS AS (
        to_tsvector(
            'english',
            COALESCE(chief_complaint, '') || ' ' ||
            COALESCE(clinical_findings, '') || ' ' ||
            COALESCE(treatment_summary, '') || ' ' ||
            COALESCE(narrative, '')
        )
    ) STORED;

CREATE INDEX IF NOT EXISTS idx_clinical_cases_fts_gin
    ON public.clinical_cases USING gin (fts);

ALTER TABLE public.ayurvedic_pdf_embeddings
    ADD COLUMN IF NOT EXISTS fts tsvector GENERATED ALWAYS AS (
        to_tsvector(
            'english',
            COALESCE(source_file, '') || ' ' ||
            COALESCE(book_title, '') || ' ' ||
            COALESCE(chunk_text, '')
        )
    ) STORED;

CREATE INDEX IF NOT EXISTS idx_ayurvedic_pdf_fts_gin
    ON public.ayurvedic_pdf_embeddings USING gin (fts);
CREATE INDEX IF NOT EXISTS idx_ayurvedic_pdf_embedding_hnsw
    ON public.ayurvedic_pdf_embeddings USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64)
    WHERE embedding IS NOT NULL;

CREATE OR REPLACE FUNCTION public.build_clinical_tsquery(p_query text)
RETURNS tsquery
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_tokens text[];
    v_pairs  text[] := ARRAY[]::text[];
    v_n      integer;
    i        integer;
    j        integer;
BEGIN
    IF p_query IS NULL OR btrim(p_query) = '' THEN
        RETURN NULL;
    END IF;

    SELECT ARRAY(
        SELECT DISTINCT lex
        FROM (
            SELECT plainto_tsquery('english', tok)::text AS lex
            FROM regexp_split_to_table(
                lower(regexp_replace(p_query, '[^a-zA-Z0-9\s-]', ' ', 'g')),
                '\s+'
            ) AS tok
            WHERE length(tok) >= 3
              AND tok !~ '^[0-9]+(yo)?$'
              AND tok NOT IN (
                  'patient', 'patients', 'male', 'female', 'woman', 'man', 'child', 'adult',
                  'year', 'years', 'old', 'age', 'aged', 'day', 'days', 'week', 'weeks',
                  'month', 'months', 'since', 'today', 'yesterday', 'recent', 'recently',
                  'history', 'present', 'presenting', 'presented', 'complaining', 'complaint',
                  'complaints', 'symptom', 'symptoms', 'feeling', 'feels', 'experiencing',
                  'having', 'associated', 'with', 'for', 'and', 'the', 'from', 'that', 'this',
                  'mild', 'moderate', 'severe', 'persistent', 'chronic', 'acute', 'general',
                  'user', 'query', 'asks', 'asking', 'want', 'wants', 'need', 'needs', 'help',
                  'home', 'remedy', 'remedies', 'ayurvedic', 'ayurveda', 'homeopathic', 'homeopathy',
                  'medicine', 'medicines', 'treatment', 'diagnosis', 'condition', 'summary',
                  'none', 'reported', 'unknown', 'normal', 'active', 'conditions', 'allergies',
                  'medications', 'clinical', 'case', 'chief', 'primary', 'please', 'tell', 'what'
              )
            LIMIT 28
        ) t
        WHERE lex IS NOT NULL
          AND btrim(lex) <> ''
          AND lex !~ '[\s|&()]'
        LIMIT 6
    ) INTO v_tokens;

    v_n := COALESCE(array_length(v_tokens, 1), 0);
    IF v_n = 0 THEN
        RETURN plainto_tsquery('english', p_query);
    ELSIF v_n = 1 THEN
        RETURN to_tsquery('english', v_tokens[1]);
    ELSIF v_n = 2 THEN
        RETURN to_tsquery('english', v_tokens[1] || ' & ' || v_tokens[2]);
    END IF;

    FOR i IN 1 .. LEAST(v_n, 4) - 1 LOOP
        FOR j IN i + 1 .. LEAST(v_n, 4) LOOP
            v_pairs := array_append(v_pairs, '(' || v_tokens[i] || ' & ' || v_tokens[j] || ')');
        END LOOP;
    END LOOP;

    RETURN to_tsquery('english', array_to_string(v_pairs, ' | '));
EXCEPTION WHEN OTHERS THEN
    RETURN plainto_tsquery('english', COALESCE(p_query, ''));
END;
$$;

CREATE OR REPLACE FUNCTION public.build_clinical_broad_tsquery(p_query text)
RETURNS tsquery
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_tokens text[];
BEGIN
    IF p_query IS NULL OR btrim(p_query) = '' THEN
        RETURN NULL;
    END IF;

    SELECT ARRAY(
        SELECT DISTINCT lex
        FROM (
            SELECT plainto_tsquery('english', tok)::text AS lex
            FROM regexp_split_to_table(
                lower(regexp_replace(p_query, '[^a-zA-Z0-9\s-]', ' ', 'g')),
                '\s+'
            ) AS tok
            WHERE length(tok) >= 3
              AND tok !~ '^[0-9]+(yo)?$'
              AND tok NOT IN (
                  'patient', 'patients', 'male', 'female', 'woman', 'man', 'child', 'adult',
                  'year', 'years', 'old', 'age', 'aged', 'day', 'days', 'week', 'weeks',
                  'month', 'months', 'since', 'today', 'yesterday', 'recent', 'recently',
                  'history', 'present', 'presenting', 'presented', 'complaining', 'complaint',
                  'complaints', 'symptom', 'symptoms', 'feeling', 'feels', 'experiencing',
                  'having', 'associated', 'with', 'for', 'and', 'the', 'from', 'that', 'this',
                  'mild', 'moderate', 'severe', 'persistent', 'chronic', 'acute', 'general',
                  'user', 'query', 'asks', 'asking', 'want', 'wants', 'need', 'needs', 'help',
                  'home', 'remedy', 'remedies', 'ayurvedic', 'ayurveda', 'homeopathic', 'homeopathy',
                  'medicine', 'medicines', 'treatment', 'diagnosis', 'condition', 'summary',
                  'none', 'reported', 'unknown', 'normal', 'active', 'conditions', 'allergies',
                  'medications', 'clinical', 'case', 'chief', 'primary', 'please', 'tell', 'what'
              )
            LIMIT 24
        ) t
        WHERE lex IS NOT NULL AND btrim(lex) <> '' AND lex !~ '[\s|&()]'
        LIMIT 6
    ) INTO v_tokens;

    IF v_tokens IS NULL OR array_length(v_tokens, 1) IS NULL THEN
        RETURN plainto_tsquery('english', p_query);
    END IF;

    RETURN to_tsquery('english', array_to_string(v_tokens, ' | '));
EXCEPTION WHEN OTHERS THEN
    RETURN plainto_tsquery('english', COALESCE(p_query, ''));
END;
$$;

CREATE OR REPLACE FUNCTION public.match_boericke_embeddings(
    query_embedding vector,
    match_threshold double precision DEFAULT 0.60,
    match_count     integer DEFAULT 10
)
RETURNS TABLE(id bigint, remedy_name text, chunk_text text, similarity double precision)
LANGUAGE plpgsql STABLE SET search_path = public, extensions AS $$
BEGIN
    PERFORM set_config('hnsw.ef_search', '100', true);
    RETURN QUERY
    SELECT be.id, be.remedy_name, be.chunk_text,
           (1 - (be.embedding <=> query_embedding))::float AS similarity
    FROM public.boericke_embeddings be
    WHERE be.embedding IS NOT NULL
      AND (1 - (be.embedding <=> query_embedding)) > match_threshold
    ORDER BY be.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.hybrid_match_boericke_embeddings(
    query_embedding vector DEFAULT NULL,
    query_text      text DEFAULT NULL,
    match_threshold double precision DEFAULT 0.58,
    match_count     integer DEFAULT 10
)
RETURNS TABLE(id bigint, remedy_name text, chunk_text text, similarity double precision)
LANGUAGE plpgsql STABLE SET search_path = public, extensions AS $$
#variable_conflict use_column
DECLARE
    v_tsq       tsquery := public.build_clinical_tsquery(query_text);
    v_broad_tsq tsquery := public.build_clinical_broad_tsquery(query_text);
BEGIN
    PERFORM set_config('hnsw.ef_search', '100', true);

    IF query_embedding IS NOT NULL AND (v_tsq IS NOT NULL OR v_broad_tsq IS NOT NULL) THEN
        RETURN QUERY
        WITH vec_hits AS (
            SELECT be.id,
                   (1 - (be.embedding <=> query_embedding))::float AS vec_sim,
                   row_number() OVER (ORDER BY be.embedding <=> query_embedding) AS v_rank
            FROM public.boericke_embeddings be
            WHERE be.embedding IS NOT NULL
              AND (1 - (be.embedding <=> query_embedding)) > LEAST(match_threshold, 0.50)
            ORDER BY be.embedding <=> query_embedding
            LIMIT GREATEST(match_count * 3, 30)
        ),
        strict_fts AS (
            SELECT be.id AS row_id,
                   ts_rank('{0.1, 0.2, 0.4, 1.0}', be.fts, v_tsq)::float AS fts_score
            FROM public.boericke_embeddings be
            WHERE v_tsq IS NOT NULL
              AND be.fts @@ v_tsq
              AND (be.embedding IS NOT NULL OR NOT EXISTS (
                  SELECT 1 FROM public.boericke_embeddings b2
                  WHERE b2.remedy_name = be.remedy_name AND b2.embedding IS NOT NULL
              ))
            ORDER BY fts_score DESC, be.id
            LIMIT GREATEST(match_count * 3, 30)
        ),
        broad_fts AS (
            SELECT be.id AS row_id,
                   (ts_rank('{0.1, 0.2, 0.4, 1.0}', be.fts, v_broad_tsq) * 0.75)::float AS fts_score
            FROM public.boericke_embeddings be
            WHERE v_broad_tsq IS NOT NULL
              AND be.fts @@ v_broad_tsq
              AND NOT EXISTS (SELECT 1 FROM strict_fts)
              AND (be.embedding IS NOT NULL OR NOT EXISTS (
                  SELECT 1 FROM public.boericke_embeddings b2
                  WHERE b2.remedy_name = be.remedy_name AND b2.embedding IS NOT NULL
              ))
            ORDER BY fts_score DESC, be.id
            LIMIT GREATEST(match_count * 3, 30)
        ),
        fts_hits AS (
            SELECT x.row_id AS id, x.fts_score,
                   row_number() OVER (ORDER BY x.fts_score DESC, x.row_id) AS f_rank
            FROM (
                SELECT sf.row_id, sf.fts_score FROM strict_fts sf
                UNION ALL
                SELECT bf.row_id, bf.fts_score FROM broad_fts bf
            ) x
        ),
        combined AS (
            SELECT COALESCE(v.id, f.id) AS row_id,
                   COALESCE(1.0 / (40.0 + v.v_rank), 0.0) + COALESCE(1.0 / (40.0 + f.f_rank), 0.0) AS rrf,
                   GREATEST(
                       COALESCE(v.vec_sim, 0.0),
                       CASE WHEN f.fts_score IS NOT NULL THEN LEAST(0.86, 0.56 + f.fts_score * 0.28) ELSE 0.0 END
                   )::float AS similarity
            FROM vec_hits v
            FULL OUTER JOIN fts_hits f ON v.id = f.id
        )
        SELECT be.id, be.remedy_name, be.chunk_text, c.similarity
        FROM combined c
        JOIN public.boericke_embeddings be ON be.id = c.row_id
        ORDER BY c.rrf DESC, c.similarity DESC
        LIMIT match_count;
        RETURN;
    END IF;

    IF query_embedding IS NOT NULL THEN
        RETURN QUERY
        SELECT * FROM public.match_boericke_embeddings(query_embedding, match_threshold, match_count);
        RETURN;
    END IF;

    IF v_tsq IS NOT NULL THEN
        RETURN QUERY
        SELECT be.id, be.remedy_name, be.chunk_text,
               LEAST(0.88, 0.58 + ts_rank('{0.1, 0.2, 0.4, 1.0}', be.fts, v_tsq) * 0.30)::float AS similarity
        FROM public.boericke_embeddings be
        WHERE be.fts @@ v_tsq
          AND (be.embedding IS NOT NULL OR NOT EXISTS (
              SELECT 1 FROM public.boericke_embeddings b2
              WHERE b2.remedy_name = be.remedy_name AND b2.embedding IS NOT NULL
          ))
        ORDER BY ts_rank('{0.1, 0.2, 0.4, 1.0}', be.fts, v_tsq) DESC, be.id
        LIMIT match_count;

        IF FOUND THEN
            RETURN;
        END IF;
    END IF;

    IF v_broad_tsq IS NOT NULL THEN
        RETURN QUERY
        SELECT be.id, be.remedy_name, be.chunk_text,
               LEAST(0.78, 0.52 + ts_rank('{0.1, 0.2, 0.4, 1.0}', be.fts, v_broad_tsq) * 0.25)::float AS similarity
        FROM public.boericke_embeddings be
        WHERE be.fts @@ v_broad_tsq
          AND (be.embedding IS NOT NULL OR NOT EXISTS (
              SELECT 1 FROM public.boericke_embeddings b2
              WHERE b2.remedy_name = be.remedy_name AND b2.embedding IS NOT NULL
          ))
        ORDER BY ts_rank('{0.1, 0.2, 0.4, 1.0}', be.fts, v_broad_tsq) DESC, be.id
        LIMIT match_count;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.match_home_remedy_embeddings(
    query_embedding vector,
    match_threshold double precision DEFAULT 0.58,
    match_count     integer DEFAULT 8
)
RETURNS TABLE(id bigint, remedy_name text, remedy_name_hindi text, ailment text, ailment_hindi text, chunk_text text, similarity double precision)
LANGUAGE plpgsql STABLE SET search_path = public, extensions AS $$
BEGIN
    PERFORM set_config('hnsw.ef_search', '100', true);
    RETURN QUERY
    SELECT hre.id, hre.remedy_name, hre.remedy_name_hindi, hre.ailment, hre.ailment_hindi, hre.chunk_text,
           (1 - (hre.embedding <=> query_embedding))::float AS similarity
    FROM public.home_remedy_embeddings hre
    WHERE hre.embedding IS NOT NULL
      AND (1 - (hre.embedding <=> query_embedding)) > match_threshold
    ORDER BY hre.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.hybrid_match_home_remedy_embeddings(
    query_embedding vector DEFAULT NULL,
    query_text      text DEFAULT NULL,
    match_threshold double precision DEFAULT 0.55,
    match_count     integer DEFAULT 8
)
RETURNS TABLE(id bigint, remedy_name text, remedy_name_hindi text, ailment text, ailment_hindi text, chunk_text text, similarity double precision)
LANGUAGE plpgsql STABLE SET search_path = public, extensions AS $$
#variable_conflict use_column
DECLARE
    v_tsq       tsquery := public.build_clinical_tsquery(query_text);
    v_broad_tsq tsquery := public.build_clinical_broad_tsquery(query_text);
BEGIN
    PERFORM set_config('hnsw.ef_search', '100', true);

    IF query_embedding IS NOT NULL AND (v_tsq IS NOT NULL OR v_broad_tsq IS NOT NULL) THEN
        RETURN QUERY
        WITH vec_hits AS (
            SELECT hre.id,
                   (1 - (hre.embedding <=> query_embedding))::float AS vec_sim,
                   row_number() OVER (ORDER BY hre.embedding <=> query_embedding) AS v_rank
            FROM public.home_remedy_embeddings hre
            WHERE hre.embedding IS NOT NULL
              AND (1 - (hre.embedding <=> query_embedding)) > LEAST(match_threshold, 0.50)
            ORDER BY hre.embedding <=> query_embedding
            LIMIT GREATEST(match_count * 4, 32)
        ),
        strict_fts AS (
            SELECT hre.id AS row_id,
                   ts_rank('{0.1, 0.2, 0.4, 1.0}', hre.fts, v_tsq)::float AS fts_score
            FROM public.home_remedy_embeddings hre
            WHERE hre.embedding IS NOT NULL
              AND v_tsq IS NOT NULL
              AND hre.fts @@ v_tsq
            ORDER BY fts_score DESC, hre.id
            LIMIT GREATEST(match_count * 4, 32)
        ),
        broad_fts AS (
            SELECT hre.id AS row_id,
                   (ts_rank('{0.1, 0.2, 0.4, 1.0}', hre.fts, v_broad_tsq) * 0.75 + CASE WHEN COALESCE(hre.remedy_name, '') <> 'Minor Home Treatment' THEN 0.05 ELSE 0 END)::float AS fts_score
            FROM public.home_remedy_embeddings hre
            WHERE hre.embedding IS NOT NULL
              AND v_broad_tsq IS NOT NULL
              AND hre.fts @@ v_broad_tsq
              AND NOT EXISTS (SELECT 1 FROM strict_fts)
            ORDER BY fts_score DESC, hre.id
            LIMIT GREATEST(match_count * 4, 32)
        ),
        fts_hits AS (
            SELECT x.row_id AS id, x.fts_score,
                   row_number() OVER (ORDER BY x.fts_score DESC, x.row_id) AS f_rank
            FROM (
                SELECT sf.row_id, sf.fts_score FROM strict_fts sf
                UNION ALL
                SELECT bf.row_id, bf.fts_score FROM broad_fts bf
            ) x
        ),
        combined AS (
            SELECT COALESCE(v.id, f.id) AS row_id,
                   COALESCE(1.0 / (40.0 + v.v_rank), 0.0) + COALESCE(1.0 / (40.0 + f.f_rank), 0.0) AS rrf,
                   GREATEST(
                       COALESCE(v.vec_sim, 0.0),
                       CASE WHEN f.fts_score IS NOT NULL THEN LEAST(0.86, 0.56 + f.fts_score * 0.28) ELSE 0.0 END
                   )::float AS similarity
            FROM vec_hits v
            FULL OUTER JOIN fts_hits f ON v.id = f.id
        ),
        deduped AS (
            SELECT DISTINCT ON (lower(COALESCE(hre.remedy_name, '')), lower(COALESCE(hre.ailment, '')))
                   hre.id, hre.remedy_name, hre.remedy_name_hindi, hre.ailment, hre.ailment_hindi,
                   hre.chunk_text, c.similarity, c.rrf
            FROM combined c
            JOIN public.home_remedy_embeddings hre ON hre.id = c.row_id
            ORDER BY lower(COALESCE(hre.remedy_name, '')), lower(COALESCE(hre.ailment, '')), c.rrf DESC, c.similarity DESC, hre.id
        )
        SELECT d.id, d.remedy_name, d.remedy_name_hindi, d.ailment, d.ailment_hindi,
               d.chunk_text, d.similarity
        FROM deduped d
        ORDER BY d.rrf DESC, d.similarity DESC
        LIMIT match_count;
        RETURN;
    END IF;

    IF query_embedding IS NOT NULL THEN
        RETURN QUERY
        SELECT * FROM public.match_home_remedy_embeddings(query_embedding, match_threshold, match_count);
        RETURN;
    END IF;

    IF v_tsq IS NOT NULL THEN
        RETURN QUERY
        WITH ranked AS (
            SELECT hre.id, hre.remedy_name, hre.remedy_name_hindi, hre.ailment, hre.ailment_hindi,
                   hre.chunk_text,
                   LEAST(0.88, 0.58 + ts_rank('{0.1, 0.2, 0.4, 1.0}', hre.fts, v_tsq) * 0.30)::float AS similarity
            FROM public.home_remedy_embeddings hre
            WHERE hre.embedding IS NOT NULL
              AND hre.fts @@ v_tsq
            ORDER BY ts_rank('{0.1, 0.2, 0.4, 1.0}', hre.fts, v_tsq) DESC, hre.id
            LIMIT GREATEST(match_count * 4, 32)
        ),
        deduped AS (
            SELECT DISTINCT ON (lower(COALESCE(r.remedy_name, '')), lower(COALESCE(r.ailment, '')))
                   r.id, r.remedy_name, r.remedy_name_hindi, r.ailment, r.ailment_hindi, r.chunk_text, r.similarity
            FROM ranked r
            ORDER BY lower(COALESCE(r.remedy_name, '')), lower(COALESCE(r.ailment, '')), r.similarity DESC, r.id
        )
        SELECT d.id, d.remedy_name, d.remedy_name_hindi, d.ailment, d.ailment_hindi, d.chunk_text, d.similarity
        FROM deduped d
        ORDER BY d.similarity DESC, d.id
        LIMIT match_count;

        IF FOUND THEN
            RETURN;
        END IF;
    END IF;

    IF v_broad_tsq IS NOT NULL THEN
        RETURN QUERY
        WITH ranked AS (
            SELECT hre.id, hre.remedy_name, hre.remedy_name_hindi, hre.ailment, hre.ailment_hindi,
                   hre.chunk_text,
                   LEAST(0.78, 0.52 + ts_rank('{0.1, 0.2, 0.4, 1.0}', hre.fts, v_broad_tsq) * 0.25)::float AS similarity
            FROM public.home_remedy_embeddings hre
            WHERE hre.embedding IS NOT NULL
              AND hre.fts @@ v_broad_tsq
            ORDER BY (ts_rank('{0.1, 0.2, 0.4, 1.0}', hre.fts, v_broad_tsq) + CASE WHEN COALESCE(hre.remedy_name, '') <> 'Minor Home Treatment' THEN 0.05 ELSE 0 END) DESC, hre.id
            LIMIT GREATEST(match_count * 4, 32)
        ),
        deduped AS (
            SELECT DISTINCT ON (lower(COALESCE(r.remedy_name, '')), lower(COALESCE(r.ailment, '')))
                   r.id, r.remedy_name, r.remedy_name_hindi, r.ailment, r.ailment_hindi, r.chunk_text, r.similarity
            FROM ranked r
            ORDER BY lower(COALESCE(r.remedy_name, '')), lower(COALESCE(r.ailment, '')), r.similarity DESC, r.id
        )
        SELECT d.id, d.remedy_name, d.remedy_name_hindi, d.ailment, d.ailment_hindi, d.chunk_text, d.similarity
        FROM deduped d
        ORDER BY d.similarity DESC, d.id
        LIMIT match_count;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.match_clinical_cases(
    query_embedding  vector,
    match_threshold  double precision DEFAULT 0.65,
    match_count      integer DEFAULT 10,
    filter_age_group text DEFAULT NULL,
    filter_gender    text DEFAULT NULL,
    filter_source    text DEFAULT NULL
)
RETURNS TABLE(id uuid, case_id text, source text, age integer, age_group text, gender text, chief_complaint text, presenting_symptoms text[], diagnosis text[], icd_codes text[], medications text[], narrative text, specialty text, similarity double precision)
LANGUAGE plpgsql STABLE SET search_path = public, extensions AS $$
BEGIN
    PERFORM set_config('hnsw.ef_search', '100', true);
    RETURN QUERY
    SELECT cc.id, cc.case_id, cc.source, cc.age, cc.age_group, cc.gender, cc.chief_complaint,
           cc.presenting_symptoms, cc.diagnosis, cc.icd_codes, cc.medications, cc.narrative, cc.specialty,
           (1 - (cc.embedding <=> query_embedding))::float AS similarity
    FROM public.clinical_cases cc
    WHERE cc.embedding IS NOT NULL
      AND (1 - (cc.embedding <=> query_embedding)) > match_threshold
      AND (filter_age_group IS NULL OR cc.age_group = filter_age_group)
      AND (filter_gender IS NULL OR cc.gender = filter_gender)
      AND (filter_source IS NULL OR cc.source = filter_source)
    ORDER BY cc.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.hybrid_match_clinical_cases(
    query_embedding  vector DEFAULT NULL,
    query_text       text DEFAULT NULL,
    match_threshold  double precision DEFAULT 0.65,
    match_count      integer DEFAULT 10,
    filter_age_group text DEFAULT NULL,
    filter_gender    text DEFAULT NULL,
    filter_source    text DEFAULT NULL
)
RETURNS TABLE(id uuid, case_id text, source text, age integer, age_group text, gender text, chief_complaint text, presenting_symptoms text[], diagnosis text[], icd_codes text[], medications text[], narrative text, specialty text, similarity double precision)
LANGUAGE plpgsql STABLE SET search_path = public, extensions AS $$
DECLARE v_tsq tsquery := public.build_clinical_tsquery(query_text);
BEGIN
    PERFORM set_config('hnsw.ef_search', '100', true);
    IF query_embedding IS NOT NULL AND v_tsq IS NOT NULL THEN
        RETURN QUERY
        WITH base AS (
            SELECT cc.* FROM public.clinical_cases cc
            WHERE (filter_age_group IS NULL OR cc.age_group = filter_age_group)
              AND (filter_gender IS NULL OR cc.gender = filter_gender)
              AND (filter_source IS NULL OR cc.source = filter_source)
        ), vec_hits AS (
            SELECT b.id, (1 - (b.embedding <=> query_embedding))::float AS vec_sim, row_number() OVER (ORDER BY b.embedding <=> query_embedding) AS v_rank
            FROM base b WHERE b.embedding IS NOT NULL AND (1 - (b.embedding <=> query_embedding)) > LEAST(match_threshold, 0.50)
            ORDER BY b.embedding <=> query_embedding LIMIT GREATEST(match_count * 3, 24)
        ), fts_hits AS (
            SELECT b.id, ts_rank_cd('{0.1, 0.2, 0.4, 1.0}', b.fts, v_tsq, 32)::float AS fts_score,
                   row_number() OVER (ORDER BY ts_rank_cd('{0.1, 0.2, 0.4, 1.0}', b.fts, v_tsq, 32) DESC) AS f_rank
            FROM base b WHERE b.fts @@ v_tsq ORDER BY fts_score DESC LIMIT GREATEST(match_count * 3, 24)
        ), combined AS (
            SELECT COALESCE(v.id, f.id) AS id, COALESCE(1.0 / (40.0 + v.v_rank), 0.0) + COALESCE(1.0 / (40.0 + f.f_rank), 0.0) AS rrf,
                   GREATEST(COALESCE(v.vec_sim, 0.0), CASE WHEN f.fts_score IS NOT NULL THEN LEAST(0.84, 0.60 + f.fts_score * 0.24) ELSE 0.0 END)::float AS similarity
            FROM vec_hits v FULL OUTER JOIN fts_hits f ON v.id = f.id
        )
        SELECT b.id, b.case_id, b.source, b.age, b.age_group, b.gender, b.chief_complaint,
               b.presenting_symptoms, b.diagnosis, b.icd_codes, b.medications, b.narrative, b.specialty, c.similarity
        FROM combined c JOIN base b ON b.id = c.id ORDER BY c.rrf DESC, c.similarity DESC LIMIT match_count;
        RETURN;
    END IF;
    IF query_embedding IS NOT NULL THEN
        RETURN QUERY SELECT * FROM public.match_clinical_cases(query_embedding, match_threshold, match_count, filter_age_group, filter_gender, filter_source);
        RETURN;
    END IF;
    IF v_tsq IS NOT NULL THEN
        RETURN QUERY SELECT cc.id, cc.case_id, cc.source, cc.age, cc.age_group, cc.gender, cc.chief_complaint,
               cc.presenting_symptoms, cc.diagnosis, cc.icd_codes, cc.medications, cc.narrative, cc.specialty,
               LEAST(0.86, 0.58 + ts_rank_cd('{0.1, 0.2, 0.4, 1.0}', cc.fts, v_tsq, 32) * 0.28)::float AS similarity
        FROM public.clinical_cases cc WHERE cc.fts @@ v_tsq
          AND (filter_age_group IS NULL OR cc.age_group = filter_age_group)
          AND (filter_gender IS NULL OR cc.gender = filter_gender)
          AND (filter_source IS NULL OR cc.source = filter_source)
        ORDER BY ts_rank_cd('{0.1, 0.2, 0.4, 1.0}', cc.fts, v_tsq, 32) DESC LIMIT match_count;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.match_conditions(
    query_embedding vector,
    match_threshold double precision DEFAULT 0.5,
    match_count     integer DEFAULT 20
)
RETURNS TABLE(id uuid, code text, name text, description text, similarity double precision)
LANGUAGE plpgsql STABLE SET search_path = public, extensions AS $$
BEGIN
    PERFORM set_config('hnsw.ef_search', '100', true);
    RETURN QUERY
    SELECT c.id, c.code, c.name, c.description, (1 - (c.embedding <=> query_embedding))::float AS similarity
    FROM public.conditions c WHERE c.embedding IS NOT NULL AND (1 - (c.embedding <=> query_embedding)) > match_threshold
    ORDER BY c.embedding <=> query_embedding LIMIT match_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.hybrid_match_conditions(
    query_embedding vector DEFAULT NULL,
    query_text      text DEFAULT NULL,
    match_threshold double precision DEFAULT 0.5,
    match_count     integer DEFAULT 20
)
RETURNS TABLE(id uuid, code text, name text, description text, similarity double precision)
LANGUAGE plpgsql STABLE SET search_path = public, extensions AS $$
DECLARE v_tsq tsquery := public.build_clinical_tsquery(query_text);
BEGIN
    PERFORM set_config('hnsw.ef_search', '100', true);
    IF query_embedding IS NOT NULL THEN
        RETURN QUERY SELECT * FROM public.match_conditions(query_embedding, match_threshold, match_count);
        RETURN;
    END IF;
    IF v_tsq IS NOT NULL THEN
        RETURN QUERY SELECT c.id, c.code, c.name, c.description, ts_rank_cd(c.search_text, v_tsq, 32)::float AS similarity
        FROM public.conditions c WHERE c.search_text @@ v_tsq ORDER BY similarity DESC LIMIT match_count;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.match_ayurvedic_pdfs(
    query_embedding vector,
    match_threshold double precision DEFAULT 0.60,
    match_count     integer DEFAULT 5
)
RETURNS TABLE(id bigint, source_file text, page_number integer, chunk_text text, similarity double precision)
LANGUAGE plpgsql STABLE SET search_path = public, extensions AS $$
BEGIN
    PERFORM set_config('hnsw.ef_search', '100', true);
    RETURN QUERY
    SELECT ap.id, ap.source_file, ap.page_number, ap.chunk_text, (1 - (ap.embedding <=> query_embedding))::float AS similarity
    FROM public.ayurvedic_pdf_embeddings ap WHERE ap.embedding IS NOT NULL AND (1 - (ap.embedding <=> query_embedding)) > match_threshold
    ORDER BY ap.embedding <=> query_embedding LIMIT match_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.hybrid_match_ayurvedic_pdfs(
    query_embedding vector DEFAULT NULL,
    query_text      text DEFAULT NULL,
    match_threshold double precision DEFAULT 0.60,
    match_count     integer DEFAULT 5
)
RETURNS TABLE(id bigint, source_file text, page_number integer, chunk_text text, similarity double precision)
LANGUAGE plpgsql STABLE SET search_path = public, extensions AS $$
DECLARE v_tsq tsquery := public.build_clinical_tsquery(query_text);
BEGIN
    PERFORM set_config('hnsw.ef_search', '100', true);
    IF query_embedding IS NOT NULL THEN
        RETURN QUERY SELECT * FROM public.match_ayurvedic_pdfs(query_embedding, match_threshold, match_count);
        RETURN;
    END IF;
    IF v_tsq IS NOT NULL THEN
        RETURN QUERY SELECT ap.id, ap.source_file, ap.page_number, ap.chunk_text,
               LEAST(0.85, 0.56 + ts_rank_cd(ap.fts, v_tsq, 32) * 0.25)::float AS similarity
        FROM public.ayurvedic_pdf_embeddings ap WHERE ap.fts @@ v_tsq
        ORDER BY ts_rank_cd(ap.fts, v_tsq, 32) DESC LIMIT match_count;
    END IF;
END;
$$;
