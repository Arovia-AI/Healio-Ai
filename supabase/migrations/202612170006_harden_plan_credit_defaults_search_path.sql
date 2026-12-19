-- ============================================================================
-- Migration: 202612170006_harden_plan_credit_defaults_search_path.sql
-- Purpose:
--   Pin search_path on private.plan_credit_defaults(TEXT) to satisfy
--   Supabase security advisor 0011_function_search_path_mutable.
-- ============================================================================

ALTER FUNCTION private.plan_credit_defaults(TEXT) SET search_path = '';
