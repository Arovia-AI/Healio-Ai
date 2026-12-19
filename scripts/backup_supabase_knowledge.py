"""
Resumable, low-compute local backup of Arovia.AI clinical, RAG & OpenHomeopath tables.

Saves compressed JSONL shards + Supabase migrations + OpenAPI schema + row counts
under `data/backups/supabase_backup_<date>/` (gitignored, zero PII/PHI user tables).

Usage:
  python -u scripts/backup_supabase_knowledge.py
  python -u scripts/backup_supabase_knowledge.py --dir data/backups/supabase_backup_2026-12-17
"""

import argparse
import datetime as dt
import gzip
import json
import os
import shutil
import time
from pathlib import Path
from urllib.parse import quote

import requests
from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env.local")
load_dotenv(ROOT_DIR / ".env")

SUPABASE_URL = os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or os.environ.get("SUPABASE_URL")
SUPABASE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
if not SUPABASE_URL or not SUPABASE_KEY:
    raise SystemExit("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local")

# Clinical knowledge, RAG embeddings & OpenHomeopath reference tables only (ZERO PII/PHI).
BACKUP_TABLES = [
    # Small/medium vector & clinical reference tables first (finish fast)
    ("ayurvedic_embeddings", 200, 0.05),
    ("boericke_embeddings", 200, 0.05),
    ("home_remedy_embeddings", 200, 0.05),
    ("clinical_cases", 200, 0.05),
    ("care_pathways", 200, 0.05),
    ("credit_action_costs", 200, 0.02),
    ("languages", 200, 0.02),
    ("skins", 200, 0.02),
    ("src_translations", 200, 0.02),
    ("main_rubrics", 500, 0.02),
    ("rem_alias", 500, 0.02),
    ("materia", 500, 0.02),
    ("sym_xrefs", 500, 0.02),
    ("remedies", 500, 0.03),
    ("sources", 500, 0.03),
    ("datadmin__main_rubrics", 200, 0.02),
    ("datadmin__materia", 200, 0.02),
    ("datadmin__rem_alias", 200, 0.02),
    ("datadmin__remedies", 200, 0.02),
    ("datadmin__sources", 200, 0.02),
    ("datadmin__symptoms", 200, 0.02),
    ("datadmin__tables", 200, 0.02),
    ("symptoms", 500, 0.04),
    # Largest vector table streamed last in gentle keyset micro-batches
    ("ayurvedic_knowledge_embeddings", 150, 0.12),
]

ROWS_PER_PART = 20_000


def make_session() -> requests.Session:
    s = requests.Session()
    s.headers.update({
        "apikey": SUPABASE_KEY,
        "Authorization": f"Bearer {SUPABASE_KEY}",
    })
    return s


def load_json(path: Path, default):
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return default


def save_json(path: Path, data):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def backup_table(
    sess: requests.Session,
    out_dir: Path,
    table: str,
    props: dict,
    batch_size: int,
    sleep_s: float,
    ckpt: dict,
):
    # Exclude generated/derived tsvector columns so exports stay compact & restorable.
    cols = [c for c, meta in props.items() if c != "fts" and meta.get("format") != "tsvector"]
    select_str = ",".join(cols) if cols else "*"
    pks = [k for k, meta in props.items() if "Primary Key" in str(meta.get("description", ""))]
    pk_col = pks[0] if len(pks) == 1 else None

    tbl_state = ckpt.get(table, {"last_pk": None, "rows_written": 0, "part_idx": 1})
    part_idx = int(tbl_state.get("part_idx", 1))
    last_pk = tbl_state.get("last_pk")
    rows_written = int(tbl_state.get("rows_written", 0))

    # Count current live rows first
    r_cnt = sess.head(
        f"{SUPABASE_URL}/rest/v1/{table}?select=*",
        headers={"Prefer": "count=exact"},
        timeout=30,
    )
    cr = r_cnt.headers.get("content-range", "")
    live_total = int(cr.split("/")[-1]) if "/" in cr and cr.split("/")[-1].isdigit() else None

    pk_type = props.get(pk_col, {}).get("type", "integer") if pk_col else None
    # Single-shot fetch only when table has <= 800 rows (safely below PostgREST 1000-row cap)
    if pk_col is None or (pk_type == "string" and live_total is not None and live_total <= 800):
        part_path = out_dir / f"{table}.part_{part_idx:03d}.jsonl.gz"
        if rows_written > 0 and live_total is not None and rows_written >= live_total and part_path.exists():
            print(f"  [skip] {table}: {rows_written} rows already backed up", flush=True)
            return
        order_q = f"?order={pk_col}.asc&select={select_str}" if pk_col else f"?select={select_str}"
        r = sess.get(f"{SUPABASE_URL}/rest/v1/{table}{order_q}", timeout=60)
        r.raise_for_status()
        data = r.json()
        with gzip.open(part_path, "wt", encoding="utf-8") as gz:
            for row in data:
                gz.write(json.dumps(row, ensure_ascii=False) + "\n")
        ckpt[table] = {
            "last_pk": None,
            "rows_written": len(data),
            "live_total_at_export": live_total,
            "part_idx": 1,
            "updated_at": dt.datetime.now().isoformat(timespec="seconds"),
        }
        save_json(out_dir / "checkpoint.json", ckpt)
        print(f"  [done] {table}: {len(data)} rows -> {part_path.name}", flush=True)
        return

    # Skip cleanly if a static smaller table is already fully exported
    if live_total == 0:
        print(f"  [empty] {table}: 0 rows", flush=True)
        ckpt[table] = {"last_pk": last_pk, "rows_written": 0, "live_total_at_export": 0, "part_idx": 1}
        save_json(out_dir / "checkpoint.json", ckpt)
        return

    part_path = out_dir / f"{table}.part_{part_idx:03d}.jsonl.gz"
    if part_path.exists() and rows_written > 0:
        part_idx += 1
        part_path = out_dir / f"{table}.part_{part_idx:03d}.jsonl.gz"

    writing_path = out_dir / f"{table}.part_{part_idx:03d}.jsonl.gz.writing"
    if writing_path.exists():
        writing_path.unlink()

    gz = None
    part_rows = 0
    fetched_this_run = 0
    consecutive_err = 0
    use_offset = (pk_type == "string")

    def _flush_part():
        nonlocal gz, part_idx, part_rows, part_path, writing_path
        if gz is not None:
            gz.close()
            gz = None
            writing_path.replace(part_path)
            ckpt[table] = {
                "last_pk": last_pk,
                "rows_written": rows_written,
                "live_total_at_export": live_total,
                "part_idx": part_idx,
                "pk_col": pk_col,
                "pk_type": pk_type,
                "updated_at": dt.datetime.now().isoformat(timespec="seconds"),
            }
            save_json(out_dir / "checkpoint.json", ckpt)
            part_idx += 1
            part_rows = 0
            part_path = out_dir / f"{table}.part_{part_idx:03d}.jsonl.gz"
            writing_path = out_dir / f"{table}.part_{part_idx:03d}.jsonl.gz.writing"

    try:
        while True:
            if use_offset:
                req_url = (
                    f"{SUPABASE_URL}/rest/v1/{table}"
                    f"?select={select_str}&order={pk_col}.asc&limit={batch_size}&offset={rows_written}"
                )
            else:
                filter_q = f"&{pk_col}=gt.{quote(str(last_pk), safe='')}" if last_pk is not None else ""
                req_url = (
                    f"{SUPABASE_URL}/rest/v1/{table}"
                    f"?select={select_str}{filter_q}&order={pk_col}.asc&limit={batch_size}"
                )
            try:
                r = sess.get(req_url, timeout=60)
                if r.status_code != 200:
                    consecutive_err += 1
                    print(f"    ! {table} HTTP {r.status_code} (retry {consecutive_err}): {r.text[:140]}", flush=True)
                    if consecutive_err >= 5:
                        raise RuntimeError(f"Aborting {table} after 5 HTTP errors")
                    time.sleep(min(2 * consecutive_err, 10))
                    continue
                rows = r.json()
                consecutive_err = 0
            except Exception as exc:
                consecutive_err += 1
                print(f"    ! {table} network err (retry {consecutive_err}): {exc}", flush=True)
                if consecutive_err >= 6:
                    raise
                time.sleep(min(3 * consecutive_err, 15))
                continue

            if not rows:
                break

            if gz is None:
                gz = gzip.open(writing_path, "wt", encoding="utf-8")

            for row in rows:
                gz.write(json.dumps(row, ensure_ascii=False) + "\n")
                last_pk = row[pk_col]
                rows_written += 1
                part_rows += 1
                fetched_this_run += 1

            if part_rows >= ROWS_PER_PART:
                _flush_part()
                if live_total and live_total > 1000:
                    print(f"    {table}: {rows_written:,} / ~{live_total:,} rows saved & committed...", flush=True)

            if len(rows) < batch_size:
                break
            if sleep_s > 0:
                time.sleep(sleep_s)
    finally:
        _flush_part()

    if table not in ckpt:
        ckpt[table] = {
            "last_pk": last_pk,
            "rows_written": rows_written,
            "live_total_at_export": live_total,
            "part_idx": 1,
            "pk_col": pk_col,
            "updated_at": dt.datetime.now().isoformat(timespec="seconds"),
        }
        save_json(out_dir / "checkpoint.json", ckpt)
    print(f"  [done] {table}: total {rows_written:,} rows (+{fetched_this_run:,} new)", flush=True)


def main():
    parser = argparse.ArgumentParser()
    default_dir = ROOT_DIR / "data" / "backups" / f"supabase_backup_{dt.date.today().isoformat()}"
    parser.add_argument("--dir", type=Path, default=default_dir, help="Backup target directory")
    parser.add_argument("--skip-vectors-large", action="store_true", help="Skip ayurvedic_knowledge_embeddings")
    args = parser.parse_args()

    out_dir: Path = args.dir if args.dir.is_absolute() else (ROOT_DIR / args.dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    print(f"Backup directory: {out_dir}", flush=True)

    sess = make_session()
    spec = sess.get(f"{SUPABASE_URL}/rest/v1/", timeout=30).json()
    save_json(out_dir / "schema_openapi.json", spec)
    defs = spec.get("definitions", {})

    # Snapshot SQL migrations & ingestion manifest locally alongside table exports
    mig_src = ROOT_DIR / "supabase" / "migrations"
    mig_dst = out_dir / "migrations"
    if mig_src.exists():
        shutil.copytree(mig_src, mig_dst, dirs_exist_ok=True)
    manifest_src = ROOT_DIR / "logs" / "newfiles_manifest.json"
    if manifest_src.exists():
        shutil.copy2(manifest_src, out_dir / "newfiles_manifest.json")

    # Capture live count inventory of all public tables (metadata only, no user data)
    table_names = sorted([p.lstrip("/") for p in spec.get("paths", {}) if not p.startswith("/rpc/") and p != "/"])
    counts = {}
    for t in table_names:
        rt = sess.head(f"{SUPABASE_URL}/rest/v1/{t}?select=*", headers={"Prefer": "count=exact"}, timeout=20)
        cr = rt.headers.get("content-range", "")
        counts[t] = int(cr.split("/")[-1]) if "/" in cr and cr.split("/")[-1].isdigit() else cr
    save_json(
        out_dir / "metadata.json",
        {
            "created_at": dt.datetime.now().isoformat(timespec="seconds"),
            "supabase_url": SUPABASE_URL,
            "excluded_pii_tables": "profiles, consultations, appointments, notifications, messages, personas, user_medical_facts, doctors, invoices, transactions, credit_transactions, credit_reservations, flagged_sessions, safety_events, banned_users, active_users, active_guests, verification_history, llm_requests, ai_latency_metrics",
            "public_table_counts": counts,
        },
    )

    ckpt_path = out_dir / "checkpoint.json"
    ckpt = load_json(ckpt_path, {})

    for table, batch_size, sleep_s in BACKUP_TABLES:
        if args.skip_vectors_large and table == "ayurvedic_knowledge_embeddings":
            continue
        if table not in defs:
            print(f"  [miss] {table}: not in OpenAPI schema", flush=True)
            continue
        backup_table(sess, out_dir, table, defs[table].get("properties", {}), batch_size, sleep_s, ckpt)

    print("Backup complete.", flush=True)


if __name__ == "__main__":
    main()
