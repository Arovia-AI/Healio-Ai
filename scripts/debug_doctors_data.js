
const { createClient } = require('@supabase/supabase-js');
const path = require('path');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env.local') });

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY;

if (!supabaseUrl || !supabaseKey) {
    console.error('Missing Supabase credentials in .env.local.');
    process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

async function debugDoctors() {
    console.log('--- Debugging Doctor Data ---');

    // 1. Fetch all doctors
    const { data: doctors, error: docError } = await supabase
        .from('doctors')
        .select('*');

    if (docError) {
        console.error('Error fetching doctors:', docError);
        return;
    }
    console.log(`Found ${doctors.length} doctor records.`);

    if (doctors.length === 0) return;

    // 2. Extract IDs
    const userIds = doctors.map(d => d.user_id);
    // console.log('Doctor User IDs:', userIds);

    // 3. Fetch corresponding profiles
    const { data: profiles, error: profError } = await supabase
        .from('profiles')
        .select('id, full_name, role')
        .in('id', userIds);

    if (profError) {
        console.error('Error fetching profiles:', profError);
        return;
    }
    console.log(`Found ${profiles.length} matching profiles.`);

    // 4. Analyze Mismatches
    const profileMap = new Map(profiles.map(p => [p.id, p]));

    doctors.forEach(d => {
        const p = profileMap.get(d.user_id);
        if (!p) {
            console.error(`[CRITICAL] Doctor (ID: ${d.id}) has user_id ${d.user_id} BUT NO PROFILE found.`);
        } else {
            console.log(`[OK] Doctor ${d.id} -> Profile: ${p.full_name} (${p.role})`);
            if (!p.full_name) console.warn(`  [WARN] Profile exists but full_name is empty/null.`);
        }
    });
}

debugDoctors();
