
const { createClient } = require('@supabase/supabase-js');
const path = require('path');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env.local') });

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY;

if (!supabaseUrl || !supabaseKey) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL or Supabase key in .env.local');
    process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

const SPECIALIZATIONS = [
    "Ayurveda",
    "General Medicine",
    "Dermatology",
    "Cardiology",
    "Gynecology",
    "Pediatrics",
    "Neurology",
    "Orthopedics",
    "Psychiatry",
    "Nutrition & Dietetics",
    "Homeopathy",
    "Physiotherapy",
    "Dentistry"
];

const NAMES = [
    { first: "Aditi", last: "Sharma", gender: "female" },
    { first: "Rahul", last: "Verma", gender: "male" },
    { first: "Priya", last: "Patel", gender: "female" },
    { first: "Amit", last: "Kumar", gender: "male" },
    { first: "Sneha", last: "Reddy", gender: "female" },
    { first: "Vikram", last: "Singh", gender: "male" },
    { first: "Anjali", last: "Gupta", gender: "female" },
    { first: "Rohan", last: "Mehta", gender: "male" }
];

async function seedDoctors() {
    console.log("--- Seeding Doctors ---");

    const defaultPassword = process.env.SEED_DOCTOR_PASSWORD;
    if (!defaultPassword) {
        console.error('Set SEED_DOCTOR_PASSWORD in .env.local or your shell before seeding test doctors.');
        process.exit(1);
    }

    for (const person of NAMES) {
        const email = `${person.first.toLowerCase()}.${person.last.toLowerCase()}.${Math.floor(Math.random() * 1000)}@arovia.test`;
        const password = defaultPassword;
        const fullName = `Dr. ${person.first} ${person.last}`;
        const specialization = SPECIALIZATIONS[Math.floor(Math.random() * SPECIALIZATIONS.length)];

        console.log(`Creating: ${fullName} (${specialization}) - ${email}`);

        // 1. Sign Up (Creates auth user + trigger creates profile)
        const { data: authData, error: authError } = await supabase.auth.signUp({
            email,
            password,
            options: {
                data: {
                    full_name: fullName,
                    role: 'doctor',
                    // Random Avatar
                    avatar_url: `https://api.dicebear.com/7.x/avataaars/svg?seed=${person.first}${person.last}`
                }
            }
        });

        if (authError) {
            console.error(`  Error creating user: ${authError.message}`);
            // If user already exists, we might want to proceed to update checks
            if (!authError.message.includes("User already registered")) {
                continue;
            }
        }

        const userId = authData.user?.id;
        if (!userId) {
            console.error("  No user ID returned.");
            continue;
        }

        console.log(`  User created/found: ${userId}`);

        // 1.5 Explicitly Ensure Profile Exists (Trigger might have failed)
        const { error: profileError } = await supabase
            .from('profiles')
            .upsert({
                id: userId,
                email: email,
                full_name: fullName,
                role: 'doctor',
                avatar_url: `https://api.dicebear.com/7.x/avataaars/svg?seed=${person.first}${person.last}`,
                updated_at: new Date().toISOString()
            }, { onConflict: 'id' });

        if (profileError) {
            console.error(`  Error upserting profile: ${profileError.message}`);
        } else {
            console.log(`  Profile ensure/updated.`);
        }

        // 2. Update Doctor Details (Trigger might have created empty doctor)
        // We update it with specific details
        const { error: docError } = await supabase
            .from('doctors')
            .upsert({
                user_id: userId,
                specialty: [specialization],
                qualification: "MBBS, MD",
                experience_years: Math.floor(Math.random() * 15) + 5,
                bio: `Experienced ${specialization} with a focus on holistic patient care.`,
                consultation_fee: (Math.floor(Math.random() * 15) + 5) * 100, // 500-2000
                verification_status: 'verified', // Auto-verify
                verified: true,
                availability: {
                    "monday": ["09:00-17:00"],
                    "tuesday": ["09:00-17:00"],
                    "wednesday": ["09:00-17:00"],
                    "thursday": ["09:00-17:00"],
                    "friday": ["09:00-17:00"]
                }
            }, { onConflict: 'user_id' });

        if (docError) {
            console.error(`  Error updating doctor details: ${docError.message}`);
        } else {
            console.log(`  Doctor details updated.`);
        }

        // Wait a bit to avoid rate limits
        await new Promise(r => setTimeout(r, 1000));
    }

    console.log("--- Seeding Complete ---");
}

seedDoctors();
