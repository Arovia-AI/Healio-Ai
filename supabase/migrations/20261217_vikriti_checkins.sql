-- ── Migration: Vikriti check-ins ─────────────────────────────────────────────
-- Date: 2026-12-17
-- Author: Arovia.AI Engineering
-- Plan ref: Prakriti & Vikriti proposal (approved), step 4
--
-- Description:
--   Stores each Vikriti (current balance) check-in a user completes in
--   Health Sync. The app reads the last 14 days of rows to work out the
--   user's current balance against their Prakriti.
--     1. kind — 'weekly' (full check-in) or 'daily' (two-tap version)
--     2. answers — the user's answers, keyed by question id
--     3. wearable_summary — Health Sync data used for this check-in, if any
--     4. vata / pitta / kapha — this check-in's scores (0–100), or NULL when
--        the check-in alone had too few signals to score
--     5. RLS — users can only read and add their own rows. Rows are
--        append-only for the app: there is no update or delete policy.
--     6. ON DELETE CASCADE — rows go when the user's account is deleted.
--     7. created_at is always set by the server on insert, so check-ins
--        can't be backdated and the 14-day window stays trustworthy.
--
-- Wellness self-assessment data, not a diagnosis.

CREATE TABLE IF NOT EXISTS public.vikriti_checkins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    kind TEXT NOT NULL CHECK (kind IN ('weekly', 'daily')),

    -- { "<question id>": <option index> }
    answers JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(answers) = 'object'),

    -- Sleep, activity and HRV/resting heart rate summary from Health Sync
    wearable_summary JSONB
        CHECK (wearable_summary IS NULL OR jsonb_typeof(wearable_summary) = 'object'),

    vata SMALLINT CHECK (vata BETWEEN 0 AND 100),
    pitta SMALLINT CHECK (pitta BETWEEN 0 AND 100),
    kapha SMALLINT CHECK (kapha BETWEEN 0 AND 100),

    questionnaire_version TEXT NOT NULL
);

-- ── Indexes ──────────────────────────────────────────────────────────────────

-- "This user's check-ins, newest first" (last 14 days, last check-in date)
CREATE INDEX IF NOT EXISTS idx_vikriti_checkins_user_created
    ON public.vikriti_checkins (user_id, created_at DESC);

-- ── Server-set timestamp ─────────────────────────────────────────────────────

-- Ignore any created_at the client sends and use the server's time instead.
CREATE OR REPLACE FUNCTION public.set_vikriti_checkin_created_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.created_at := NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_vikriti_checkins_created_at ON public.vikriti_checkins;
CREATE TRIGGER trg_vikriti_checkins_created_at
    BEFORE INSERT ON public.vikriti_checkins
    FOR EACH ROW
    EXECUTE FUNCTION public.set_vikriti_checkin_created_at();

-- ── Row Level Security ───────────────────────────────────────────────────────

ALTER TABLE public.vikriti_checkins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own vikriti check-ins" ON public.vikriti_checkins;
CREATE POLICY "Users can view own vikriti check-ins"
    ON public.vikriti_checkins FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own vikriti check-ins" ON public.vikriti_checkins;
CREATE POLICY "Users can insert own vikriti check-ins"
    ON public.vikriti_checkins FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

-- No UPDATE or DELETE policies: with RLS on, the app cannot change or remove
-- check-ins. Revoke the privileges as well so this stays true even if a
-- broader policy is added later. Account deletion still removes rows via
-- ON DELETE CASCADE.
REVOKE UPDATE, DELETE ON public.vikriti_checkins FROM anon, authenticated;

-- Policies only filter rows; signed-in users also need the table privileges
-- themselves, or every read fails with "permission denied" (42501).
GRANT SELECT, INSERT ON public.vikriti_checkins TO authenticated;
