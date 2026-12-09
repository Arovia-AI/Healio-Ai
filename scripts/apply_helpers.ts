import postgres from 'postgres';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

async function main() {
    const sqlFilePath = path.join(__dirname, 'create_reingest_helpers.sql');
    const sqlContent = fs.readFileSync(sqlFilePath, 'utf-8');

    const connStr = process.env.SUPABASE_DB_CONNECTION_STRING || process.env.DATABASE_URL || '';
    if (!connStr) {
        console.error('Missing SUPABASE_DB_CONNECTION_STRING or DATABASE_URL in .env.local');
        process.exit(1);
    }

    const sql = postgres(connStr, {
        ssl: { rejectUnauthorized: false },
        max: 1,
        idle_timeout: 5,
        connect_timeout: 8
    });

    try {
        console.log('Executing SQL helper script...');
        await sql.unsafe(sqlContent);
        console.log('\n======================================================');
        console.log('✅ SUCCESS! Executed SQL helper script via direct IPv6 IP!');
        console.log('======================================================\n');
        await sql.end();
        process.exit(0);
    } catch (err: any) {
        console.error('FAILED:', err.message || err);
        await sql.end().catch(() => {});
        process.exit(1);
    }
}

main();
