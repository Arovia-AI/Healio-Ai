const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env.local') });

async function importSql() {
    const sqlFilePath = path.resolve(process.cwd(), 'OpenHomeopath.sql', 'OpenHomeopath.sql');

    if (!fs.existsSync(sqlFilePath)) {
        console.error(`SQL file not found at ${sqlFilePath}`);
        process.exit(1);
    }

    const projectRef = process.env.SUPABASE_PROJECT_REF || (process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0] : '');
    const dbPassword = process.env.SUPABASE_DB_PASSWORD;
    const poolerHost = process.env.SUPABASE_POOLER_HOST || 'aws-0-ap-southeast-1.pooler.supabase.com';

    if (!projectRef || !dbPassword) {
        console.error('❌ Missing SUPABASE_PROJECT_REF/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_DB_PASSWORD in .env.local');
        process.exit(1);
    }

    console.log("Starting psql import...");

    try {
        // psql is the most reliable way to pipe a 164MB sql file
        // We wrap password in PGPASSWORD env var to avoid command line parsing issues
        execSync(`psql -h ${poolerHost} -p 6543 -U postgres.${projectRef} -d postgres -f "${sqlFilePath}"`, {
            env: { ...process.env, PGPASSWORD: dbPassword },
            stdio: 'inherit'
        });
        console.log("✅ Import successful!");
    } catch (err) {
        console.error("❌ Import failed:", err.message);
    }
}

importSql();
