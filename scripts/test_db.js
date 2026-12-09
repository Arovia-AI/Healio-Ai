const { Client } = require('pg');
const path = require('path');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env.local') });

async function test() {
    const projectRef = process.env.SUPABASE_PROJECT_REF || (process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0] : '');
    const dbPassword = process.env.SUPABASE_DB_PASSWORD;
    const poolerHost = process.env.SUPABASE_POOLER_HOST || 'aws-0-ap-southeast-1.pooler.supabase.com';
    if (!projectRef || !dbPassword) {
        console.error('❌ Missing SUPABASE_PROJECT_REF/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_DB_PASSWORD in .env.local');
        process.exit(1);
    }

    console.log("Testing connection with IPv4 pooler config...");
    const client = new Client({
        user: `postgres.${projectRef}`,
        password: dbPassword,
        host: poolerHost,
        port: 6543,
        database: "postgres",
        ssl: { rejectUnauthorized: false }
    });

    try {
        await client.connect();
        console.log("Success! Connected to Supabase Pooler IPv4.");
        await client.end();
    } catch (e) {
        console.log("FAIL:", e.message);
    }
}

test();
