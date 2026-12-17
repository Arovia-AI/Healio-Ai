-- ============================================================================
-- Migration: 202612170001_pro_rag_schema_and_security.sql
-- Purpose:
--   Zero-touch schema fixes, view security_invoker conversion, RLS enforcement
--   on all 41 exposed public tables, trigger/profile hardening, 13 FK indexes,
--   and SECURITY DEFINER RPC permission hardening (<2s DDL, no vector builds).
-- ============================================================================

SET LOCAL statement_timeout = '120000';

-- 0. Private internal schema (not exposed via PostgREST)
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = (SELECT auth.uid())
          AND p.role = 'admin'
    );
$$;

REVOKE ALL ON FUNCTION private.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.get_inbox_participant_name(p_target_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
    SELECT p.full_name
    FROM public.profiles p
    WHERE p.id = p_target_user_id
      AND (
          (SELECT auth.uid()) = p_target_user_id
          OR private.is_admin()
          OR EXISTS (
              SELECT 1
              FROM public.appointments a
              LEFT JOIN public.doctors d ON d.id = a.doctor_id
              WHERE (a.patient_id = (SELECT auth.uid()) AND d.user_id = p_target_user_id)
                 OR (d.user_id = (SELECT auth.uid()) AND a.patient_id = p_target_user_id)
          )
      )
    LIMIT 1;
$$;

REVOKE ALL ON FUNCTION private.get_inbox_participant_name(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_inbox_participant_name(uuid) TO authenticated, service_role;

-- 1. Restore missing sequences/defaults & recreate missing ayurvedic_pdf_embeddings
CREATE SEQUENCE IF NOT EXISTS public.ayurvedic_knowledge_embeddings_id_seq AS bigint;
SELECT setval(
    'public.ayurvedic_knowledge_embeddings_id_seq',
    GREATEST(COALESCE((SELECT MAX(id) FROM public.ayurvedic_knowledge_embeddings), 0), 1),
    true
);
ALTER TABLE public.ayurvedic_knowledge_embeddings
    ALTER COLUMN id SET DEFAULT nextval('public.ayurvedic_knowledge_embeddings_id_seq'),
    ALTER COLUMN created_at SET DEFAULT now();
ALTER SEQUENCE public.ayurvedic_knowledge_embeddings_id_seq
    OWNED BY public.ayurvedic_knowledge_embeddings.id;

ALTER TABLE public.clinical_cases
    ALTER COLUMN id SET DEFAULT gen_random_uuid(),
    ALTER COLUMN created_at SET DEFAULT now();

CREATE TABLE IF NOT EXISTS public.ayurvedic_pdf_embeddings (
    id          bigserial PRIMARY KEY,
    source_file text NOT NULL,
    book_title  text,
    page_number integer,
    chunk_text  text NOT NULL,
    embedding   vector(768),
    created_at  timestamptz DEFAULT now()
);

-- 2. Missing application RPCs
CREATE OR REPLACE FUNCTION public.regenerate_arovia_credits(p_user_id uuid)
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT public.regenerate_healio_credits(p_user_id);
$$;

CREATE OR REPLACE FUNCTION public.increment_video_views(video_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.wellness_videos
    SET views_count = COALESCE(views_count, 0) + 1
    WHERE id = video_id
      AND is_published = true;
END;
$$;

-- 3. Views with security_invoker = true (fixes all 6 SECURITY errors)
CREATE OR REPLACE VIEW public.ai_latency_stats
WITH (security_invoker = true) AS
SELECT count(*) AS total_requests,
       round(avg(latency_ms)) AS avg_latency,
       percentile_cont(0.50::double precision) WITHIN GROUP (ORDER BY latency_ms::double precision) AS p50_latency,
       percentile_cont(0.95::double precision) WITHIN GROUP (ORDER BY latency_ms::double precision) AS p95_latency,
       percentile_cont(0.99::double precision) WITHIN GROUP (ORDER BY latency_ms::double precision) AS p99_latency,
       count(*) FILTER (WHERE NOT success) AS error_count
FROM public.ai_latency_metrics
WHERE created_at > (now() - interval '24 hours');

CREATE OR REPLACE VIEW public.pending_doctors_count
WITH (security_invoker = true) AS
SELECT count(*) AS count
FROM public.doctors
WHERE verification_status = 'pending'::text;

CREATE OR REPLACE VIEW public.flagged_sessions_count
WITH (security_invoker = true) AS
SELECT count(*) AS count
FROM public.flagged_sessions
WHERE status = 'pending'::text;

CREATE OR REPLACE VIEW public.doctor_revenue_summary
WITH (security_invoker = true) AS
SELECT d.id AS doctor_id,
       d.user_id,
       count(DISTINCT a.id) AS total_consultations,
       count(DISTINCT CASE WHEN a.status = 'completed'::text THEN a.id ELSE NULL::uuid END) AS completed_consultations,
       COALESCE(sum(CASE WHEN i.status = 'paid'::text THEN i.doctor_payout ELSE 0::numeric END), 0::numeric) AS total_revenue,
       COALESCE(sum(CASE WHEN i.status = 'pending'::text THEN i.doctor_payout ELSE 0::numeric END), 0::numeric) AS pending_revenue,
       COALESCE(sum(CASE WHEN i.status = 'approved'::text THEN i.doctor_payout ELSE 0::numeric END), 0::numeric) AS approved_revenue
FROM public.doctors d
LEFT JOIN public.appointments a ON a.doctor_id = d.id
LEFT JOIN public.invoices i ON i.doctor_id = d.id
GROUP BY d.id, d.user_id;

CREATE OR REPLACE VIEW public.platform_revenue_summary
WITH (security_invoker = true) AS
SELECT count(DISTINCT id) AS total_invoices,
       count(DISTINCT CASE WHEN status = 'paid'::text THEN id ELSE NULL::uuid END) AS paid_invoices,
       COALESCE(sum(CASE WHEN status = 'paid'::text THEN platform_fee ELSE 0::numeric END), 0::numeric) AS total_platform_revenue,
       COALESCE(sum(CASE WHEN status = 'paid'::text THEN total_amount ELSE 0::numeric END), 0::numeric) AS total_transaction_volume,
       COALESCE(sum(CASE WHEN status = 'pending'::text THEN platform_fee ELSE 0::numeric END), 0::numeric) AS pending_platform_revenue
FROM public.invoices i;

CREATE OR REPLACE VIEW public.doctor_inbox_view
WITH (security_invoker = true) AS
SELECT a.id AS appointment_id,
       a.doctor_id,
       a.patient_id,
       private.get_inbox_participant_name(a.patient_id) AS patient_name,
       NULL::text AS patient_avatar,
       last_msg.content AS last_message,
       last_msg.created_at AS last_message_time,
       last_msg.type AS last_message_type,
       COALESCE(unread_stats.unread_count, 0::bigint) AS unread_count
FROM public.appointments a
JOIN public.doctors d ON d.id = a.doctor_id
LEFT JOIN LATERAL (
    SELECT m.content, m.created_at, m.type
    FROM public.messages m
    WHERE m.appointment_id = a.id
    ORDER BY m.created_at DESC
    LIMIT 1
) last_msg ON true
LEFT JOIN LATERAL (
    SELECT count(*) AS unread_count
    FROM public.messages m
    WHERE m.appointment_id = a.id
      AND m.is_read = false
      AND m.sender_id <> d.user_id
) unread_stats ON true;

CREATE OR REPLACE VIEW public.patient_inbox_view
WITH (security_invoker = true) AS
SELECT a.id AS appointment_id,
       a.created_at AS appointment_created_at,
       a.doctor_id,
       a.patient_id,
       private.get_inbox_participant_name(d.user_id) AS doctor_name,
       NULL::text AS doctor_avatar,
       last_msg.content AS last_message,
       last_msg.created_at AS last_message_time,
       last_msg.type AS last_message_type,
       COALESCE(unread_stats.unread_count, 0::bigint) AS unread_count,
       COALESCE(last_msg.created_at, a.created_at) AS latest_activity_at
FROM public.appointments a
JOIN public.doctors d ON d.id = a.doctor_id
LEFT JOIN LATERAL (
    SELECT m.content, m.created_at, m.type
    FROM public.messages m
    WHERE m.appointment_id = a.id
    ORDER BY m.created_at DESC
    LIMIT 1
) last_msg ON true
LEFT JOIN LATERAL (
    SELECT count(*) AS unread_count
    FROM public.messages m
    WHERE m.appointment_id = a.id
      AND m.is_read = false
      AND m.sender_id <> a.patient_id
) unread_stats ON true;

-- 4. Enable RLS on all 41 remaining public tables
ALTER TABLE public.ayurvedic_knowledge_embeddings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.boericke_embeddings            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinical_cases                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ayurvedic_pdf_embeddings       ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read ayurvedic knowledge" ON public.ayurvedic_knowledge_embeddings;
CREATE POLICY "Public read ayurvedic knowledge"
    ON public.ayurvedic_knowledge_embeddings FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Public read boericke" ON public.boericke_embeddings;
CREATE POLICY "Public read boericke"
    ON public.boericke_embeddings FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Public read clinical cases" ON public.clinical_cases;
CREATE POLICY "Public read clinical cases"
    ON public.clinical_cases FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Public read ayurvedic pdfs" ON public.ayurvedic_pdf_embeddings;
CREATE POLICY "Public read ayurvedic pdfs"
    ON public.ayurvedic_pdf_embeddings FOR SELECT TO anon, authenticated USING (true);

ALTER TABLE public.active_guests          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.active_users           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive__main_rubrics  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive__materia       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive__rem_alias     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive__remedies      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive__sources       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive__sym_rem       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive__sym_rem_refs  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive__sym_src       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive__symptoms      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banned_users           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.custom_materia         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.custom_rep             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datadmin__main_rubrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datadmin__materia      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datadmin__rem_alias    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datadmin__remedies     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datadmin__sources      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datadmin__symptoms     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datadmin__tables       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.languages              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.main_rubrics           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.materia                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rem_alias              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.remedies               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rep_sym                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repertorizations       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skins                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sources                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.src_translations       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sym_src                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sym_stats              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sym_status             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sym_synonyms           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sym_xrefs              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.symptoms               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users                  ENABLE ROW LEVEL SECURITY;

-- 5. Harden handle_new_user() & protect profiles privileged columns
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_role       text;
    v_full_name  text;
    v_phone      text;
    v_avatar_url text;
BEGIN
    v_role := CASE
        WHEN lower(COALESCE(NEW.raw_user_meta_data->>'role', 'patient')) = 'doctor' THEN 'doctor'
        ELSE 'patient'
    END;
    v_full_name := COALESCE(
        NEW.raw_user_meta_data->>'full_name',
        NEW.raw_user_meta_data->>'name',
        ''
    );
    v_phone := NEW.raw_user_meta_data->>'phone';
    v_avatar_url := COALESCE(
        NEW.raw_user_meta_data->>'avatar_url',
        NEW.raw_user_meta_data->>'picture'
    );

    INSERT INTO public.profiles (id, email, role, full_name, phone, avatar_url, created_at, updated_at)
    VALUES (NEW.id, NEW.email, v_role, v_full_name, v_phone, v_avatar_url, NOW(), NOW())
    ON CONFLICT (id) DO UPDATE SET
        email      = EXCLUDED.email,
        full_name  = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
        phone      = COALESCE(EXCLUDED.phone, public.profiles.phone),
        avatar_url = COALESCE(EXCLUDED.avatar_url, public.profiles.avatar_url),
        updated_at = NOW();

    IF v_role = 'doctor' THEN
        INSERT INTO public.doctors (user_id, verification_status, verified, created_at, updated_at)
        VALUES (NEW.id, 'pending', FALSE, NOW(), NOW())
        ON CONFLICT (user_id) DO NOTHING;
    END IF;

    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'handle_new_user error for user %: %', NEW.id, SQLERRM;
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

CREATE OR REPLACE FUNCTION public.protect_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, auth
AS $$
DECLARE
    v_claim_role text := NULLIF(current_setting('request.jwt.claim.role', true), '');
BEGIN
    IF v_claim_role = 'service_role'
       OR current_user IN ('postgres', 'supabase_admin')
       OR private.is_admin() THEN
        RETURN NEW;
    END IF;

    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.credits_balance IS DISTINCT FROM OLD.credits_balance
       OR NEW.subscription_credits IS DISTINCT FROM OLD.subscription_credits
       OR NEW.purchased_credits IS DISTINCT FROM OLD.purchased_credits
       OR NEW.credits_plan IS DISTINCT FROM OLD.credits_plan
       OR NEW.subscription_plan IS DISTINCT FROM OLD.subscription_plan
       OR NEW.is_premium IS DISTINCT FROM OLD.is_premium
       OR NEW.is_suspended IS DISTINCT FROM OLD.is_suspended
       OR NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
       OR NEW.suspended_by IS DISTINCT FROM OLD.suspended_by
       OR NEW.suspended_reason IS DISTINCT FROM OLD.suspended_reason
       OR NEW.stripe_customer_id IS DISTINCT FROM OLD.stripe_customer_id THEN
        RAISE EXCEPTION 'Insufficient privileges to modify protected profile fields';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_privileged_columns
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_profile_privileged_columns();

-- 6. Consolidate RLS Policies (auth_rls_initplan + multiple_permissive_policies)
DROP POLICY IF EXISTS "care_pathways" ON public.care_pathways;
DROP POLICY IF EXISTS "Anyone can read care pathways" ON public.care_pathways;
DROP POLICY IF EXISTS "Authenticated users can manage pathways" ON public.care_pathways;
CREATE POLICY "Anyone can read care pathways"
    ON public.care_pathways FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Public conditions are viewable by everyone" ON public.conditions;
DROP POLICY IF EXISTS "Service role can update conditions" ON public.conditions;
DROP POLICY IF EXISTS "Service role can upload conditions" ON public.conditions;
CREATE POLICY "Public conditions are viewable by everyone"
    ON public.conditions FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "System can insert notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users can view own notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users can update own notifications" ON public.notifications;
CREATE POLICY "Users can view own notifications"
    ON public.notifications FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "Users can update own notifications"
    ON public.notifications FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Service role can insert safety events" ON public.safety_events;
CREATE POLICY "Admins can view safety events"
    ON public.safety_events FOR SELECT TO authenticated USING (private.is_admin());

DROP POLICY IF EXISTS "Admins can update suspension status" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Profiles select policy"
    ON public.profiles FOR SELECT TO authenticated
    USING (
        (SELECT auth.uid()) = id
        OR private.is_admin()
        OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.user_id = profiles.id AND d.verified = true)
        OR EXISTS (
            SELECT 1 FROM public.appointments a
            LEFT JOIN public.doctors d ON d.id = a.doctor_id
            WHERE (a.patient_id = (SELECT auth.uid()) AND d.user_id = profiles.id)
               OR (d.user_id = (SELECT auth.uid()) AND a.patient_id = profiles.id)
        )
    );
CREATE POLICY "Profiles update policy"
    ON public.profiles FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = id OR private.is_admin())
    WITH CHECK ((SELECT auth.uid()) = id OR private.is_admin());

DROP POLICY IF EXISTS "Authenticated users can view verified doctors" ON public.doctors;
DROP POLICY IF EXISTS "Doctors can view own entry" ON public.doctors;
DROP POLICY IF EXISTS "Doctors can update own entry" ON public.doctors;
DROP POLICY IF EXISTS "Doctors can update own onboarding progress" ON public.doctors;
CREATE POLICY "Doctors select policy"
    ON public.doctors FOR SELECT TO authenticated
    USING (verified = true OR (SELECT auth.uid()) = user_id OR private.is_admin());
CREATE POLICY "Doctors update policy"
    ON public.doctors FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id OR private.is_admin())
    WITH CHECK ((SELECT auth.uid()) = user_id OR private.is_admin());

DROP POLICY IF EXISTS "Admins can view all appointments" ON public.appointments;
DROP POLICY IF EXISTS "Doctors can book appointments" ON public.appointments;
DROP POLICY IF EXISTS "Doctors can update own appointments" ON public.appointments;
DROP POLICY IF EXISTS "Doctors can view own appointments" ON public.appointments;
DROP POLICY IF EXISTS "Patients can book appointments" ON public.appointments;
DROP POLICY IF EXISTS "Patients can view own appointments" ON public.appointments;
CREATE POLICY "Appointments select policy"
    ON public.appointments FOR SELECT TO authenticated
    USING (
        (SELECT auth.uid()) = patient_id
        OR private.is_admin()
        OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = appointments.doctor_id AND d.user_id = (SELECT auth.uid()))
    );
CREATE POLICY "Appointments insert policy"
    ON public.appointments FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = patient_id
        OR private.is_admin()
        OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = appointments.doctor_id AND d.user_id = (SELECT auth.uid()))
    );
CREATE POLICY "Appointments update policy"
    ON public.appointments FOR UPDATE TO authenticated
    USING (
        private.is_admin()
        OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = appointments.doctor_id AND d.user_id = (SELECT auth.uid()))
    );
CREATE POLICY "Appointments delete policy"
    ON public.appointments FOR DELETE TO authenticated
    USING (private.is_admin());

DROP POLICY IF EXISTS "Admins can view all clinical notes" ON public.clinical_notes;
DROP POLICY IF EXISTS "Doctors can manage own clinical notes" ON public.clinical_notes;
DROP POLICY IF EXISTS "Doctors can view own clinical notes" ON public.clinical_notes;
DROP POLICY IF EXISTS "Patients can view own clinical notes" ON public.clinical_notes;
CREATE POLICY "Clinical notes select policy"
    ON public.clinical_notes FOR SELECT TO authenticated
    USING (
        (SELECT auth.uid()) = patient_id
        OR private.is_admin()
        OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = clinical_notes.doctor_id AND d.user_id = (SELECT auth.uid()))
    );
CREATE POLICY "Clinical notes insert policy"
    ON public.clinical_notes FOR INSERT TO authenticated
    WITH CHECK (EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = clinical_notes.doctor_id AND d.user_id = (SELECT auth.uid())));
CREATE POLICY "Clinical notes update policy"
    ON public.clinical_notes FOR UPDATE TO authenticated
    USING (EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = clinical_notes.doctor_id AND d.user_id = (SELECT auth.uid())));
CREATE POLICY "Clinical notes delete policy"
    ON public.clinical_notes FOR DELETE TO authenticated
    USING (EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = clinical_notes.doctor_id AND d.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "Admins can manage all invoices" ON public.invoices;
DROP POLICY IF EXISTS "Doctors can create own invoices" ON public.invoices;
DROP POLICY IF EXISTS "Doctors can view own invoices" ON public.invoices;
DROP POLICY IF EXISTS "Patients can view own invoices" ON public.invoices;
CREATE POLICY "Invoices select policy"
    ON public.invoices FOR SELECT TO authenticated
    USING (
        (SELECT auth.uid()) = patient_id
        OR private.is_admin()
        OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = invoices.doctor_id AND d.user_id = (SELECT auth.uid()))
    );
CREATE POLICY "Invoices insert policy"
    ON public.invoices FOR INSERT TO authenticated
    WITH CHECK (
        private.is_admin()
        OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = invoices.doctor_id AND d.user_id = (SELECT auth.uid()))
    );
CREATE POLICY "Invoices update policy"
    ON public.invoices FOR UPDATE TO authenticated USING (private.is_admin());
CREATE POLICY "Invoices delete policy"
    ON public.invoices FOR DELETE TO authenticated USING (private.is_admin());

DROP POLICY IF EXISTS "Admins can manage all transactions" ON public.transactions;
DROP POLICY IF EXISTS "Doctors can view own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Patients can view own transactions" ON public.transactions;
CREATE POLICY "Transactions select policy"
    ON public.transactions FOR SELECT TO authenticated
    USING (
        (SELECT auth.uid()) = patient_id
        OR private.is_admin()
        OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = transactions.doctor_id AND d.user_id = (SELECT auth.uid()))
    );
CREATE POLICY "Transactions insert policy"
    ON public.transactions FOR INSERT TO authenticated WITH CHECK (private.is_admin());
CREATE POLICY "Transactions update policy"
    ON public.transactions FOR UPDATE TO authenticated USING (private.is_admin());
CREATE POLICY "Transactions delete policy"
    ON public.transactions FOR DELETE TO authenticated USING (private.is_admin());

DROP POLICY IF EXISTS "Users manage their own personas" ON public.personas;
DROP POLICY IF EXISTS "Users can view own personas" ON public.personas;
DROP POLICY IF EXISTS "Users can insert own personas" ON public.personas;
DROP POLICY IF EXISTS "Users can update own personas" ON public.personas;
DROP POLICY IF EXISTS "Users can delete own personas" ON public.personas;
CREATE POLICY "Personas owner access"
    ON public.personas FOR ALL TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Anyone can view published videos" ON public.wellness_videos;
DROP POLICY IF EXISTS "Doctors can view own videos" ON public.wellness_videos;
DROP POLICY IF EXISTS "Doctors can insert own videos" ON public.wellness_videos;
DROP POLICY IF EXISTS "Doctors can update own videos" ON public.wellness_videos;
DROP POLICY IF EXISTS "Doctors can delete own videos" ON public.wellness_videos;
CREATE POLICY "Wellness videos select policy"
    ON public.wellness_videos FOR SELECT TO anon, authenticated
    USING (
        is_published = true
        OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = wellness_videos.doctor_id AND d.user_id = (SELECT auth.uid()))
    );
CREATE POLICY "Doctors can insert own videos"
    ON public.wellness_videos FOR INSERT TO authenticated
    WITH CHECK (EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = wellness_videos.doctor_id AND d.user_id = (SELECT auth.uid())));
CREATE POLICY "Doctors can update own videos"
    ON public.wellness_videos FOR UPDATE TO authenticated
    USING (EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = wellness_videos.doctor_id AND d.user_id = (SELECT auth.uid())));
CREATE POLICY "Doctors can delete own videos"
    ON public.wellness_videos FOR DELETE TO authenticated
    USING (EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = wellness_videos.doctor_id AND d.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "Admins can view all verification history" ON public.verification_history;
DROP POLICY IF EXISTS "Doctors can view own verification history" ON public.verification_history;
CREATE POLICY "Verification history select policy"
    ON public.verification_history FOR SELECT TO authenticated
    USING (
        private.is_admin()
        OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = verification_history.doctor_id AND d.user_id = (SELECT auth.uid()))
    );

DROP POLICY IF EXISTS "Participants can view messages" ON public.messages;
DROP POLICY IF EXISTS "Participants can insert messages" ON public.messages;
DROP POLICY IF EXISTS "Participants can update messages" ON public.messages;
CREATE POLICY "Participants can view messages"
    ON public.messages FOR SELECT TO authenticated
    USING (EXISTS (
        SELECT 1 FROM public.appointments a
        WHERE a.id = messages.appointment_id
          AND (a.patient_id = (SELECT auth.uid())
               OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = a.doctor_id AND d.user_id = (SELECT auth.uid())))
    ));
CREATE POLICY "Participants can insert messages"
    ON public.messages FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = sender_id
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.id = messages.appointment_id
              AND (a.patient_id = (SELECT auth.uid())
                   OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = a.doctor_id AND d.user_id = (SELECT auth.uid())))
        )
    );
CREATE POLICY "Participants can update messages"
    ON public.messages FOR UPDATE TO authenticated
    USING (EXISTS (
        SELECT 1 FROM public.appointments a
        WHERE a.id = messages.appointment_id
          AND (a.patient_id = (SELECT auth.uid())
               OR EXISTS (SELECT 1 FROM public.doctors d WHERE d.id = a.doctor_id AND d.user_id = (SELECT auth.uid())))
    ));

DROP POLICY IF EXISTS "Users can view own consultations" ON public.consultations;
DROP POLICY IF EXISTS "Users can insert own consultations" ON public.consultations;
CREATE POLICY "Users can view own consultations"
    ON public.consultations FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "Users can insert own consultations"
    ON public.consultations FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can read own credit transactions" ON public.credit_transactions;
CREATE POLICY "Users can read own credit transactions"
    ON public.credit_transactions FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can read own credit reservations" ON public.credit_reservations;
CREATE POLICY "Users can read own credit reservations"
    ON public.credit_reservations FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can read own llm requests" ON public.llm_requests;
CREATE POLICY "Users can read own llm requests"
    ON public.llm_requests FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can view own medical facts" ON public.user_medical_facts;
DROP POLICY IF EXISTS "Users can insert own medical facts" ON public.user_medical_facts;
DROP POLICY IF EXISTS "Users can update own medical facts" ON public.user_medical_facts;
DROP POLICY IF EXISTS "Users can soft-delete own medical facts" ON public.user_medical_facts;
CREATE POLICY "Users can view own medical facts"
    ON public.user_medical_facts FOR SELECT TO authenticated
    USING ((SELECT auth.uid()) = user_id AND deleted_at IS NULL);
CREATE POLICY "Users can insert own medical facts"
    ON public.user_medical_facts FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY "Users can update own medical facts"
    ON public.user_medical_facts FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY "Users can soft-delete own medical facts"
    ON public.user_medical_facts FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Admins can view flagged sessions" ON public.flagged_sessions;
CREATE POLICY "Admins can view flagged sessions"
    ON public.flagged_sessions FOR ALL TO authenticated USING (private.is_admin()) WITH CHECK (private.is_admin());

DROP POLICY IF EXISTS "Admins can view ai metrics" ON public.ai_latency_metrics;
CREATE POLICY "Admins can view ai metrics"
    ON public.ai_latency_metrics FOR SELECT TO authenticated USING (private.is_admin());

DROP POLICY IF EXISTS "Admins manage qna" ON public.clinical_qna;
CREATE POLICY "Admins manage qna"
    ON public.clinical_qna FOR ALL TO authenticated USING (private.is_admin()) WITH CHECK (private.is_admin());

-- 7. Covering Indexes on all 13 Unindexed Foreign Keys
CREATE INDEX IF NOT EXISTS idx_appointments_diagnosis_ref_id    ON public.appointments (diagnosis_ref_id);
CREATE INDEX IF NOT EXISTS idx_doctors_verified_by              ON public.doctors (verified_by);
CREATE INDEX IF NOT EXISTS idx_flagged_sessions_consultation_id ON public.flagged_sessions (consultation_id);
CREATE INDEX IF NOT EXISTS idx_flagged_sessions_resolved_by     ON public.flagged_sessions (resolved_by);
CREATE INDEX IF NOT EXISTS idx_flagged_sessions_user_id         ON public.flagged_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_invoices_clinical_notes_id       ON public.invoices (clinical_notes_id);
CREATE INDEX IF NOT EXISTS idx_invoices_reviewed_by             ON public.invoices (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_messages_sender_id               ON public.messages (sender_id);
CREATE INDEX IF NOT EXISTS idx_profiles_suspended_by            ON public.profiles (suspended_by);
CREATE INDEX IF NOT EXISTS idx_safety_events_user_id            ON public.safety_events (user_id);
CREATE INDEX IF NOT EXISTS idx_transactions_appointment_id      ON public.transactions (appointment_id);
CREATE INDEX IF NOT EXISTS idx_user_medical_facts_superseded_by ON public.user_medical_facts (superseded_by);
CREATE INDEX IF NOT EXISTS idx_verification_history_changed_by  ON public.verification_history (changed_by);

-- 8. Harden SECURITY DEFINER RPC permissions & lock function search_path
DO $$
DECLARE
    v_fn record;
BEGIN
    FOR v_fn IN
        SELECT p.oid::regprocedure AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
              'generate_invoice_number', 'generate_transaction_id',
              'calculate_invoice_amounts', 'set_invoice_number_trigger',
              'set_transaction_id_trigger', 'calculate_uptime',
              'update_updated_at_column', 'derive_profile_pregnancy_capacity',
              'healio_credit_cost', 'update_onboarding_step',
              'get_user_auth_status', 'increment_usage',
              'approve_doctor', 'request_doctor_info', 'reject_doctor',
              'get_doctor_today_stats', 'get_doctor_earnings',
              'get_doctor_weekly_stats', 'add_credits',
              'increment_chat_count', 'grant_monthly_credits',
              'spend_credits', 'get_usage_summary', 'spend_credits_for_action',
              'consume_healio_credits', 'match_user_medical_facts',
              'regenerate_healio_credits', 'regenerate_arovia_credits',
              'reserve_arovia_credits', 'capture_arovia_credits',
              'release_arovia_credits', 'find_cases_by_symptoms',
              'get_planetayurveda_batch', 'match_ayurvedic_embeddings',
              'search_ayurvedic_qna', 'record_consent', 'request_data_deletion'
          )
    LOOP
        EXECUTE format('ALTER FUNCTION %s SET search_path = public, extensions;', v_fn.sig);
    END LOOP;

    FOR v_fn IN
        SELECT p.oid::regprocedure AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.prosecdef = true
    LOOP
        IF v_fn.sig::text LIKE 'increment_video_views(%' THEN
            EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon;', v_fn.sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role;', v_fn.sig);
        ELSIF v_fn.sig::text LIKE 'handle_new_user(%' THEN
            EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated;', v_fn.sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO supabase_auth_admin, service_role;', v_fn.sig);
        ELSE
            EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated;', v_fn.sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role;', v_fn.sig);
        END IF;
    END LOOP;
END;
$$;
