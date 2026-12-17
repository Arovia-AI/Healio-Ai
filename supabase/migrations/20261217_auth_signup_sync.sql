-- =============================================================================
-- Arovia.AI — Auth Signup, Profile Sync & Email Update Migration
-- Date: 2026-12-17
-- Purpose:
--   1. Harden public.handle_new_user() with SET search_path = public,
--      schema-qualified table names, role sanitization (no admin self-assign),
--      and default starter credits matching 20260825_credit_system_redesign.sql.
--   2. Sync email updates from auth.users -> public.profiles.
--   3. Provide ensure_user_profile() RPC so authenticated clients can safely
--      self-heal a missing profile row without exposing an unsafe INSERT policy.
-- =============================================================================

-- 1. Ensure expected profile & doctor columns exist
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS credits_balance NUMERIC(10, 2) DEFAULT 100,
  ADD COLUMN IF NOT EXISTS subscription_credits NUMERIC(10, 2) DEFAULT 100,
  ADD COLUMN IF NOT EXISTS purchased_credits NUMERIC(10, 2) DEFAULT 0;

ALTER TABLE public.doctors
  ADD COLUMN IF NOT EXISTS is_profile_complete BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS onboarding_step INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Ensure RLS remains enabled on profiles & doctors
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctors ENABLE ROW LEVEL SECURITY;

-- 2. Hardened handle_new_user() trigger function
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw_role TEXT;
  v_role TEXT;
  v_full_name TEXT;
  v_phone TEXT;
  v_avatar_url TEXT;
BEGIN
  v_raw_role := LOWER(COALESCE(NEW.raw_user_meta_data->>'role', 'patient'));
  -- Prevent client-side privilege escalation via signup metadata
  IF v_raw_role IN ('patient', 'doctor') THEN
    v_role := v_raw_role;
  ELSE
    v_role := 'patient';
  END IF;

  v_full_name := NULLIF(
    TRIM(COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', '')),
    ''
  );
  v_phone := NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'phone', '')), '');
  v_avatar_url := NULLIF(
    TRIM(COALESCE(NEW.raw_user_meta_data->>'avatar_url', NEW.raw_user_meta_data->>'picture', '')),
    ''
  );

  INSERT INTO public.profiles (
    id,
    email,
    role,
    full_name,
    phone,
    avatar_url,
    credits_balance,
    subscription_credits,
    purchased_credits,
    created_at,
    updated_at
  )
  VALUES (
    NEW.id,
    NEW.email,
    v_role,
    v_full_name,
    v_phone,
    v_avatar_url,
    100,
    100,
    0,
    NOW(),
    NOW()
  )
  ON CONFLICT (id) DO UPDATE SET
    email = COALESCE(EXCLUDED.email, public.profiles.email),
    -- Preserve existing admin/doctor roles on conflict
    role = CASE
      WHEN public.profiles.role IN ('admin', 'doctor') THEN public.profiles.role
      ELSE EXCLUDED.role
    END,
    full_name = COALESCE(EXCLUDED.full_name, public.profiles.full_name),
    phone = COALESCE(EXCLUDED.phone, public.profiles.phone),
    avatar_url = COALESCE(EXCLUDED.avatar_url, public.profiles.avatar_url),
    updated_at = NOW();

  IF v_role = 'doctor' THEN
    INSERT INTO public.doctors (
      user_id,
      verification_status,
      verified,
      is_profile_complete,
      onboarding_step,
      created_at,
      updated_at
    )
    VALUES (
      NEW.id,
      'pending',
      FALSE,
      FALSE,
      0,
      NOW(),
      NOW()
    )
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'handle_new_user fallback for user %: %', NEW.id, SQLERRM;
  BEGIN
    INSERT INTO public.profiles (id, email, role, created_at, updated_at)
    VALUES (NEW.id, NEW.email, 'patient', NOW(), NOW())
    ON CONFLICT (id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- 3. Sync email updates from auth.users -> public.profiles
CREATE OR REPLACE FUNCTION public.handle_user_email_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public.profiles
    SET email = NEW.email,
        updated_at = NOW()
    WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_email_updated ON auth.users;
CREATE TRIGGER on_auth_user_email_updated
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_user_email_sync();

-- 4. Safe self-healing RPC for authenticated users missing a profiles row
CREATE OR REPLACE FUNCTION public.ensure_user_profile()
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_auth_user RECORD;
  v_profile public.profiles;
  v_role TEXT;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF FOUND THEN
    RETURN v_profile;
  END IF;

  SELECT id, email, raw_user_meta_data INTO v_auth_user
  FROM auth.users
  WHERE id = v_uid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auth user % not found', v_uid;
  END IF;

  v_role := LOWER(COALESCE(v_auth_user.raw_user_meta_data->>'role', 'patient'));
  IF v_role NOT IN ('patient', 'doctor') THEN
    v_role := 'patient';
  END IF;

  INSERT INTO public.profiles (
    id,
    email,
    role,
    full_name,
    phone,
    avatar_url,
    credits_balance,
    subscription_credits,
    purchased_credits,
    created_at,
    updated_at
  )
  VALUES (
    v_auth_user.id,
    v_auth_user.email,
    v_role,
    NULLIF(TRIM(COALESCE(v_auth_user.raw_user_meta_data->>'full_name', v_auth_user.raw_user_meta_data->>'name', '')), ''),
    NULLIF(TRIM(COALESCE(v_auth_user.raw_user_meta_data->>'phone', '')), ''),
    NULLIF(TRIM(COALESCE(v_auth_user.raw_user_meta_data->>'avatar_url', v_auth_user.raw_user_meta_data->>'picture', '')), ''),
    100,
    100,
    0,
    NOW(),
    NOW()
  )
  ON CONFLICT (id) DO UPDATE SET
    email = COALESCE(EXCLUDED.email, public.profiles.email),
    updated_at = NOW()
  RETURNING * INTO v_profile;

  IF v_role = 'doctor' THEN
    INSERT INTO public.doctors (
      user_id,
      verification_status,
      verified,
      is_profile_complete,
      onboarding_step,
      created_at,
      updated_at
    )
    VALUES (
      v_auth_user.id,
      'pending',
      FALSE,
      FALSE,
      0,
      NOW(),
      NOW()
    )
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  RETURN v_profile;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_user_profile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_user_profile() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO postgres, service_role;
GRANT EXECUTE ON FUNCTION public.handle_user_email_sync() TO postgres, service_role;
