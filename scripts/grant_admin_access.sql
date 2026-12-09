-- Grant admin access to a specific user (replace <ADMIN_EMAIL> before running)
-- Run this in Supabase SQL Editor (Dashboard -> SQL Editor)

DO $$
DECLARE
    target_user_id UUID;
    target_email TEXT := '<ADMIN_EMAIL>';
BEGIN
    IF target_email = '<ADMIN_EMAIL>' THEN
        RAISE EXCEPTION 'Replace <ADMIN_EMAIL> with the target user email before executing.';
    END IF;

    -- Get the user ID from auth.users
    SELECT id INTO target_user_id FROM auth.users WHERE email = target_email;

    IF target_user_id IS NOT NULL THEN
        -- Upsert profile (Insert if not exists, Update if exists)
        INSERT INTO public.profiles (id, email, role, full_name)
        VALUES (target_user_id, target_email, 'admin', 'Admin User')
        ON CONFLICT (id) DO UPDATE
        SET role = 'admin';
        
        RAISE NOTICE 'SUCCESS: User % (%) is now an admin.', target_user_id, target_email;
    ELSE
        RAISE NOTICE 'ERROR: User % not found in auth.users. Please sign up first.', target_email;
    END IF;
END $$;

-- Verify the result
SELECT p.id, p.role, p.email
FROM profiles p
WHERE p.email = '<ADMIN_EMAIL>';
