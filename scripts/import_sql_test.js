const { Client } = require('pg');
const path = require('path');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env.local') });

async function testConnection() {
    const projectRef = process.env.SUPABASE_PROJECT_REF || (process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0] : '');
    const dbPassword = process.env.SUPABASE_DB_PASSWORD;
    if (!projectRef || !dbPassword) {
        console.error('❌ Missing SUPABASE_PROJECT_REF/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_DB_PASSWORD in .env.local');
        process.exit(1);
    }
    const url = process.env.SUPABASE_DB_CONNECTION_STRING || `postgresql://postgres:${encodeURIComponent(dbPassword)}@db.${projectRef}.supabase.co:5432/postgres`;

    // Try raw string first
    let client = new Client({ connectionString: url });

    try {
        await client.connect();
        console.log("SUCCESS! Connected with raw string.");
        await client.end();
        return;
    } catch (err) {
        console.error("Failed with raw string:", err.message);
    }

    // Now try parsed
    try {
        console.log("Trying parsed connection...");
        const client2 = new Client({
            user: "postgres",
            password: dbPassword,
            host: `db.${projectRef}.supabase.co`,
            port: 5432,
            database: "postgres",
            ssl: { rejectUnauthorized: false }
        });
        await client2.connect();
        console.log("SUCCESS! Connected with parsed params.");
        await client2.end();
    } catch (e) {
        console.error("Failed with parsed params:", e.message);
    }
}

testConnection();
