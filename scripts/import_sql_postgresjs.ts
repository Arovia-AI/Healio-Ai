import fs from 'fs';
import path from 'path';
import postgres from 'postgres';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

async function importSql() {
    const sqlFilePath = path.resolve(process.cwd(), 'OpenHomeopath.sql', 'OpenHomeopath.sql');

    if (!fs.existsSync(sqlFilePath)) {
        console.error(`SQL file not found at ${sqlFilePath}`);
        process.exit(1);
    }

    const projectRef = process.env.SUPABASE_PROJECT_REF || (process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0] : '');
    const dbPassword = process.env.SUPABASE_DB_PASSWORD;
    const poolerHost = process.env.SUPABASE_POOLER_HOST || 'aws-0-ap-south-1.pooler.supabase.com';
    if (!projectRef || !dbPassword) {
        console.error('❌ Missing SUPABASE_PROJECT_REF/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_DB_PASSWORD in .env.local');
        process.exit(1);
    }

    console.log("Connecting using Postgres.js (object config)...");
    const sql = postgres({
        host: poolerHost,
        port: 6543,
        database: "postgres",
        username: `postgres.${projectRef}`,
        password: dbPassword,
        ssl: 'require',
        max: 1
    });

    try {
        console.log("Connected! Reading SQL file...");
        const fileContent = fs.readFileSync(sqlFilePath, 'utf8');

        console.log("Executing SQL (this will take a few minutes)...");
        // Postgres.js handles large query strings natively using the simple query protocol
        await sql.unsafe(fileContent);

        console.log("✅ Import successful!");
    } catch (err) {
        console.error("❌ Import failed:", err.message);
    } finally {
        await sql.end();
    }
}

importSql().catch(err => {
    console.error("FATAL ERROR:");
    console.error(err);
    process.exit(1);
});
