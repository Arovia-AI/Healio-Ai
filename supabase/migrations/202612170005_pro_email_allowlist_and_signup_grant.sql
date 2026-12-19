-- ============================================================================
-- Migration: 202612170005_pro_email_allowlist_and_signup_grant.sql
-- Purpose:
--   1. Create `public.pro_email_allowlist` (with RLS enabled, admin-only access)
--      so pre-approved emails automatically receive Arovia Plus/Pro on signup
--      and when added/updated for existing users.
--   2. Attach triggers on `public.pro_email_allowlist` and `public.profiles`
--      so existing and future signups stay in sync idempotently.
--   3. Keep seed PII out of version control — add approved emails via Admin UI or private SQL.
-- ============================================================================

-- 1. Allowlist table
CREATE TABLE IF NOT EXISTS public.pro_email_allowlist (
    email      TEXT PRIMARY KEY CHECK (email = lower(btrim(email)) AND email <> ''),
    full_name  TEXT,
    plan       TEXT NOT NULL DEFAULT 'pro' CHECK (plan IN ('plus', 'pro')),
    notes      TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.pro_email_allowlist ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can manage pro allowlist" ON public.pro_email_allowlist;
CREATE POLICY "Admins can manage pro allowlist"
    ON public.pro_email_allowlist
    FOR ALL
    TO authenticated
    USING (private.is_admin())
    WITH CHECK (private.is_admin());

REVOKE ALL ON TABLE public.pro_email_allowlist FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pro_email_allowlist TO authenticated, service_role;

-- 2. Shared helper for plan credit grant & rollover cap defaults
CREATE OR REPLACE FUNCTION private.plan_credit_defaults(p_plan TEXT)
RETURNS TABLE (monthly_grant INTEGER, rollover_cap INTEGER)
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT
        CASE p_plan
            WHEN 'pro'  THEN 120
            WHEN 'plus' THEN 40
            ELSE 0
        END AS monthly_grant,
        CASE p_plan
            WHEN 'pro'  THEN 360
            WHEN 'plus' THEN 120
            ELSE 0
        END AS rollover_cap;
$$;

REVOKE ALL ON FUNCTION private.plan_credit_defaults(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.plan_credit_defaults(TEXT) TO service_role;

-- 3. Normalize allowlist email before insert/update
CREATE OR REPLACE FUNCTION public.normalize_pro_allowlist_email()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.email := lower(btrim(NEW.email));
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normalize_pro_allowlist_email ON public.pro_email_allowlist;
CREATE TRIGGER trg_normalize_pro_allowlist_email
    BEFORE INSERT OR UPDATE ON public.pro_email_allowlist
    FOR EACH ROW
    EXECUTE FUNCTION public.normalize_pro_allowlist_email();

-- 4. Auto-apply allowlisted plan when a profile is inserted (signup) or email updated
CREATE OR REPLACE FUNCTION public.apply_pro_email_allowlist()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, private
AS $$
DECLARE
    v_email      TEXT;
    v_plan       TEXT;
    v_grant      INTEGER;
    v_cap        INTEGER;
    v_old_sub    NUMERIC(10,2);
    v_old_pur    NUMERIC(10,2);
    v_new_sub    NUMERIC(10,2);
    v_needs_plan BOOLEAN;
BEGIN
    v_email := lower(btrim(COALESCE(
        NULLIF(NEW.email, ''),
        (SELECT u.email FROM auth.users u WHERE u.id = NEW.id)
    )));

    IF v_email IS NULL OR v_email = '' THEN
        RETURN NEW;
    END IF;

    SELECT a.plan
    INTO v_plan
    FROM public.pro_email_allowlist a
    WHERE a.email = v_email;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    v_needs_plan := TG_OP = 'INSERT'
        OR COALESCE(OLD.subscription_plan, 'free') IS DISTINCT FROM v_plan
        OR COALESCE(OLD.credits_plan, 'free') IS DISTINCT FROM v_plan;

    SELECT d.monthly_grant, d.rollover_cap
    INTO v_grant, v_cap
    FROM private.plan_credit_defaults(v_plan) d;

    NEW.subscription_plan       := v_plan;
    NEW.credits_plan            := v_plan;
    NEW.is_premium              := TRUE;
    NEW.premium_since           := COALESCE(NEW.premium_since, NOW());
    NEW.premium_expires_at      := NULL;
    NEW.subscription_started_at := COALESCE(NEW.subscription_started_at, NOW());
    NEW.credits_monthly_grant   := v_grant;
    NEW.credits_rollover_cap    := v_cap;

    IF v_needs_plan THEN
        v_old_sub := COALESCE(NEW.subscription_credits, NEW.credits_balance, 100);
        v_old_pur := COALESCE(NEW.purchased_credits, 0);
        v_new_sub := LEAST(v_old_sub + v_grant, v_cap);

        NEW.subscription_credits := v_new_sub;
        NEW.credits_balance      := v_new_sub + v_old_pur;
        NEW.credits_granted_at   := NOW();
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_apply_pro_email_allowlist ON public.profiles;
CREATE TRIGGER trg_apply_pro_email_allowlist
    BEFORE INSERT OR UPDATE OF email ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.apply_pro_email_allowlist();

-- 5. Record audit entry when a new profile is created with an allowlisted plan
CREATE OR REPLACE FUNCTION public.log_allowlist_signup_grant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_email TEXT;
    v_grant INTEGER;
BEGIN
    IF COALESCE(NEW.subscription_plan, 'free') NOT IN ('plus', 'pro') THEN
        RETURN NEW;
    END IF;

    v_email := lower(btrim(COALESCE(
        NULLIF(NEW.email, ''),
        (SELECT u.email FROM auth.users u WHERE u.id = NEW.id)
    )));

    IF v_email IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.pro_email_allowlist a
        WHERE a.email = v_email AND a.plan = NEW.subscription_plan
    ) THEN
        RETURN NEW;
    END IF;

    v_grant := COALESCE(NEW.credits_monthly_grant, 0);
    IF v_grant > 0 THEN
        INSERT INTO public.credit_transactions (
            user_id, amount, delta, balance_after, action, reason, description
        )
        VALUES (
            NEW.id,
            v_grant,
            v_grant,
            COALESCE(NEW.credits_balance, 0),
            'admin_adjust',
            'pro_allowlist_signup',
            'Auto-granted Arovia ' || initcap(NEW.subscription_plan) || ' access on signup'
        );
    END IF;

    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_allowlist_signup_grant ON public.profiles;
CREATE TRIGGER trg_log_allowlist_signup_grant
    AFTER INSERT ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.log_allowlist_signup_grant();

-- 6. Auto-upgrade existing profiles whenever an email is added/updated in allowlist
CREATE OR REPLACE FUNCTION public.sync_existing_profile_from_allowlist()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, private
AS $$
DECLARE
    v_grant INTEGER;
    v_cap   INTEGER;
    v_row   RECORD;
BEGIN
    SELECT d.monthly_grant, d.rollover_cap
    INTO v_grant, v_cap
    FROM private.plan_credit_defaults(NEW.plan) d;

    FOR v_row IN
        WITH candidate AS (
            SELECT
                p.id,
                COALESCE(p.subscription_credits, p.credits_balance, 0) AS old_sub,
                COALESCE(p.purchased_credits, 0) AS old_pur
            FROM public.profiles p
            LEFT JOIN auth.users u ON u.id = p.id
            WHERE lower(btrim(COALESCE(NULLIF(p.email, ''), u.email, ''))) = NEW.email
              AND (
                  COALESCE(p.subscription_plan, 'free') IS DISTINCT FROM NEW.plan
                  OR COALESCE(p.credits_plan, 'free') IS DISTINCT FROM NEW.plan
                  OR COALESCE(p.is_premium, FALSE) IS NOT TRUE
              )
            FOR UPDATE OF p
        ),
        upd AS (
            UPDATE public.profiles p
            SET subscription_plan       = NEW.plan,
                credits_plan            = NEW.plan,
                is_premium              = TRUE,
                premium_since           = COALESCE(p.premium_since, NOW()),
                premium_expires_at      = NULL,
                subscription_started_at = COALESCE(p.subscription_started_at, NOW()),
                credits_monthly_grant   = v_grant,
                credits_rollover_cap    = v_cap,
                credits_granted_at      = NOW(),
                subscription_credits    = LEAST(candidate.old_sub + v_grant, v_cap),
                credits_balance         = LEAST(candidate.old_sub + v_grant, v_cap) + candidate.old_pur,
                updated_at              = NOW()
            FROM candidate
            WHERE p.id = candidate.id
            RETURNING
                p.id,
                p.credits_balance,
                (LEAST(candidate.old_sub + v_grant, v_cap) - candidate.old_sub) AS added_delta
        )
        SELECT id, credits_balance, added_delta FROM upd
    LOOP
        IF v_row.added_delta > 0 THEN
            INSERT INTO public.credit_transactions (
                user_id, amount, delta, balance_after, action, reason, description
            )
            VALUES (
                v_row.id,
                v_row.added_delta,
                v_row.added_delta,
                v_row.credits_balance,
                'admin_adjust',
                'pro_allowlist_grant',
                'Granted Arovia ' || initcap(NEW.plan) || ' plan access (+' || v_row.added_delta || ' credits)'
            );
        END IF;
    END LOOP;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_existing_profile_from_allowlist ON public.pro_email_allowlist;
CREATE TRIGGER trg_sync_existing_profile_from_allowlist
    AFTER INSERT OR UPDATE OF email, plan ON public.pro_email_allowlist
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_existing_profile_from_allowlist();

-- Lock down SECURITY DEFINER trigger functions from direct client/RPC calls
REVOKE ALL ON FUNCTION public.normalize_pro_allowlist_email() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_pro_email_allowlist() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.log_allowlist_signup_grant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_existing_profile_from_allowlist() FROM PUBLIC, anon, authenticated;

-- 7. Allowlist emails are seeded directly via Supabase SQL Editor / Admin UI (never commit personal emails to public git).
