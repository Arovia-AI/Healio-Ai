import os
import sqlite3

path = "data/backups/ayurvedic_knowledge_embeddings_backup.sqlite"
if os.path.exists(path):
    size_mb = os.path.getsize(path) / (1024 * 1024)
    mtime = os.path.getmtime(path)
    import datetime
    ts = datetime.datetime.fromtimestamp(mtime)
    print(f"Backup file: {path}")
    print(f"Size: {size_mb:.2f} MB")
    print(f"Last modified: {ts}")
    
    conn = sqlite3.connect(path)
    cur = conn.cursor()
    cur.execute("SELECT count(*) FROM ayurvedic_knowledge_embeddings;")
    cnt = cur.fetchone()[0]
    print(f"Row count in backup: {cnt}")
    conn.close()
else:
    print("Backup file NOT found")
