import psycopg2
import sqlite3
import os
import time
import sys
from urllib.parse import urlparse
from dotenv import load_dotenv

load_dotenv('.env.local')

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

project_ref = os.getenv('SUPABASE_PROJECT_REF') or (urlparse(os.getenv('NEXT_PUBLIC_SUPABASE_URL', '')).hostname or '').split('.')[0]
db_password = os.getenv('SUPABASE_DB_PASSWORD', '')
if not project_ref or not db_password:
    raise SystemExit("Missing SUPABASE_PROJECT_REF/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_DB_PASSWORD in .env.local")

os.makedirs("data/backups", exist_ok=True)
sqlite_path = "data/backups/ayurvedic_knowledge_embeddings_backup.sqlite"

# Delete partial backup and start fresh
if os.path.exists(sqlite_path):
    os.remove(sqlite_path)
    print("Removed partial backup, starting fresh...")

print("Connecting to Supabase PostgreSQL...")
pg_conn = psycopg2.connect(
    host=f"db.{project_ref}.supabase.co",
    port=5432,
    user="postgres",
    password=db_password,
    dbname="postgres",
    sslmode="require",
    connect_timeout=20
)
pg_cur = pg_conn.cursor("backup_cursor")

sql_conn = sqlite3.connect(sqlite_path)
sql_cur = sql_conn.cursor()

sql_cur.execute("""
    CREATE TABLE IF NOT EXISTS ayurvedic_knowledge_embeddings (
        id INTEGER PRIMARY KEY,
        source TEXT,
        book TEXT,
        category TEXT,
        page INTEGER,
        section TEXT,
        text TEXT,
        keywords TEXT,
        embedding TEXT,
        created_at TEXT
    );
""")
sql_conn.commit()

print("Streaming all 84,201 rows from Supabase -> local SQLite...")
t0 = time.time()
pg_cur.execute("""
    SELECT id, source, book, category, page, section, text, keywords::text, embedding::text, created_at::text
    FROM public.ayurvedic_knowledge_embeddings
    ORDER BY id;
""")

batch_size = 5000
total_inserted = 0

while True:
    rows = pg_cur.fetchmany(batch_size)
    if not rows:
        break
    sql_cur.executemany("""
        INSERT OR REPLACE INTO ayurvedic_knowledge_embeddings 
        (id, source, book, category, page, section, text, keywords, embedding, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    """, rows)
    sql_conn.commit()
    total_inserted += len(rows)
    elapsed = time.time() - t0
    pct = total_inserted / 84201 * 100
    print(f"  Backed up {total_inserted:,} / 84,201 rows ({pct:.1f}%) in {elapsed:.1f}s")

sql_conn.close()
pg_cur.close()
pg_conn.close()

size_mb = os.path.getsize(sqlite_path) / (1024 * 1024)
print(f"\n[BACKUP COMPLETE] {total_inserted:,} rows saved to {sqlite_path} ({size_mb:.1f} MB) in {time.time()-t0:.1f}s")
