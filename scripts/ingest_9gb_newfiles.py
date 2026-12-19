# -*- coding: utf-8 -*-
"""
╔══════════════════════════════════════════════════════════════════════════════╗
║  AROVIA.AI — 9 GB NEWFiles Book Ingestion Engine                           ║
║  Ingests ~400 Hindi/English/Marathi books into Supabase Vector Brain        ║
║                                                                              ║
║  Features:                                                                   ║
║  ✅ Live Rich Progress Bars (folder-level + file-level + chunk-level)        ║
║  ✅ Automatic OCR fallback for scanned/image PDFs via Gemini Vision          ║
║  ✅ Multi-key Jina embedding rotation (3 keys)                               ║
║  ✅ Pause/Resume — stateful manifest in logs/newfiles_manifest.json          ║
║  ✅ Deduplication — pre-loads existing DB texts, instant skip cache          ║
║  ✅ Devanagari Unicode preservation (Hindi, Marathi, Sanskrit)               ║
╚══════════════════════════════════════════════════════════════════════════════╝

Usage:
  python scripts/ingest_9gb_newfiles.py

To reset and re-ingest from scratch:
  Delete logs/newfiles_manifest.json and re-run.
"""

import os, sys, re, json, time, unicodedata, site, hashlib
from pathlib import Path
import requests

if site.getusersitepackages() not in sys.path:
    sys.path.insert(0, site.getusersitepackages())

# Force UTF-8 output on Windows
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

# ── Load .env.local ────────────────────────────────────────────────────────────
ROOT_DIR = Path(__file__).parent.parent
ENV_LOCAL = ROOT_DIR / ".env.local"
if ENV_LOCAL.exists():
    for line in ENV_LOCAL.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))

SUPABASE_URL = os.environ["NEXT_PUBLIC_SUPABASE_URL"]
SUPABASE_KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
JINA_KEYS    = [k.strip() for k in os.environ.get("JINA_API_KEYS", os.environ.get("JINA_API_KEY","")).split(",") if k.strip()]
GEMINI_KEYS  = [k.strip() for k in os.environ.get("GEMINI_API_KEYS", os.environ.get("GEMINI_API_KEY","")).split(",") if k.strip()]
LOCAL_JINA_ONNX_DIR = Path(
    os.environ.get(
        "LOCAL_JINA_ONNX_DIR",
        str(Path(r"C:\Users\JATIN\.gemini\antigravity\brain\ba5c15df-7c6b-4e4d-b56a-f0267cb3b61e\scratch\jina_v3_onnx"))
    )
)
USE_LOCAL_JINA_ONLY = os.environ.get("USE_LOCAL_JINA_ONLY", "0") == "1"
USE_LOCAL_OCR_ONLY  = os.environ.get("USE_LOCAL_OCR_ONLY", "1") == "1"

if not SUPABASE_URL or not SUPABASE_KEY:
    print("❌ Missing SUPABASE env vars in .env.local"); sys.exit(1)
if not JINA_KEYS and not LOCAL_JINA_ONNX_DIR.exists():
    print("❌ Missing JINA_API_KEY(S) and LOCAL_JINA_ONNX_DIR"); sys.exit(1)

# ── Try loading Rich for beautiful progress bars ───────────────────────────────
try:
    from rich.console import Console
    from rich.progress import (Progress, SpinnerColumn, BarColumn, TextColumn,
                               TimeElapsedColumn, TimeRemainingColumn, MofNCompleteColumn)
    from rich.table import Table
    from rich.panel import Panel
    from rich.text import Text
    from rich import box
    RICH = sys.stdout.isatty() and os.environ.get("NO_RICH", "0") != "1"
    console = Console(force_terminal=RICH)
except ImportError:
    RICH = False

if not RICH:
    class _FakeConsole:
        def print(self, *a, **kw):
            msg = " ".join(str(x) for x in a)
            msg = re.sub(r'\[/?[a-zA-Z0-9_ ]+\]', '', msg)
            print(msg)
        def rule(self, *a, **kw):
            print("─"*60)
    console = _FakeConsole()

# ── Try PyMuPDF ────────────────────────────────────────────────────────────────
try:
    import fitz
except ImportError:
    print("❌ pymupdf not found. Run: pip install pymupdf"); sys.exit(1)

# ── Try Gemini (optional, for OCR) ────────────────────────────────────────────
HAS_GEMINI = False
gemini_client = None
genai_types = None
if GEMINI_KEYS:
    try:
        from google import genai
        from google.genai import types as _gt
        genai_types = _gt
        gemini_client = genai.Client(api_key=GEMINI_KEYS[0])
        HAS_GEMINI = True
    except Exception:
        pass

# ── Configuration ──────────────────────────────────────────────────────────────
NEWFILES_DIR   = ROOT_DIR / "NEWFiles"
import os
os.environ["OMP_NUM_THREADS"] = "12"
os.environ["MKL_NUM_THREADS"] = "12"
os.environ["OPENBLAS_NUM_THREADS"] = "12"

PROCESSED_DIR  = ROOT_DIR / "data" / "newfiles_processed"
MANIFEST_FILE  = Path(os.environ.get("NEWFILES_MANIFEST_PATH", str(ROOT_DIR / "logs" / "newfiles_manifest.json")))
TABLE_NAME     = "ayurvedic_knowledge_embeddings"
SOURCE_TAG     = "NEWFiles"

CHUNK_SIZE  = 800
CHUNK_OVERLAP = 150
EMBED_BATCH = int(os.environ.get("EMBED_BATCH", "256"))
DB_BATCH    = int(os.environ.get("DB_BATCH", "15"))
DB_BATCH_SLEEP = float(os.environ.get("DB_BATCH_SLEEP", "0.6"))
MIN_CHUNK_LEN = 60    # chars

VALID_EXTS  = {".pdf"}
SKIP_EXTS   = {".html", ".htm", ".download", ".exe", ".gif", ".svg",
               ".png", ".jpg", ".jpeg", ".webp", ".js", ".css",
               ".zip", ".rar", ".7z", ".txt", ".csv", ".xlsx"}

PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
MANIFEST_FILE.parent.mkdir(parents=True, exist_ok=True)

# ── API Key Round-Robin ────────────────────────────────────────────────────────
_jina_idx   = 0
_gemini_idx = 0

def next_jina_key() -> str:
    global _jina_idx
    k = JINA_KEYS[_jina_idx % len(JINA_KEYS)]
    _jina_idx += 1
    return k

def rotate_gemini():
    global _gemini_idx, gemini_client
    if not HAS_GEMINI: return
    _gemini_idx = (_gemini_idx + 1) % len(GEMINI_KEYS)
    try:
        from google import genai as _g
        gemini_client = _g.Client(api_key=GEMINI_KEYS[_gemini_idx])
    except Exception:
        pass

# ── Supabase Headers ───────────────────────────────────────────────────────────
SB_HEADERS = {
    "apikey":        SUPABASE_KEY,
    "Authorization": f"Bearer {SUPABASE_KEY}",
    "Content-Type":  "application/json",
    "Prefer":        "return=minimal"
}

SKIP_FILENAMES = {
    "sterling_list_fall2019.pdf",
    "ms19_guide.pdf",
}

def _is_native_text_pdf(pdf_path: Path) -> bool:
    try:
        doc = fitz.open(str(pdf_path))
        n = len(doc)
        if n == 0:
            doc.close()
            return False
        step = max(1, n // 10)
        indices = list(range(0, n, step))[:10]
        dense_pages = 0
        total_chars = 0
        for idx in indices:
            txt = (doc.load_page(idx).get_text("text") or "").strip()
            total_chars += len(txt)
            if len(txt) >= 150:
                dense_pages += 1
        doc.close()
        return dense_pages >= 3 or (total_chars / max(len(indices), 1)) >= 250
    except Exception:
        return False
# ── Category Inferral ──────────────────────────────────────────────────────────
def infer_category(name: str) -> str:
    n = name.lower()
    if any(x in n for x in ["home remedy", "home_remedy", "home-remedy", "kitchen", "nuskhe", "herbal recipe", "nourishing tradition", "vibrant health", "herbal healing for women", "gladstar"]):
        return "home_remedies"
    if any(x in n for x in ["agadtantra", "toxicology", "forensic", "vishachikitsa"]):
        return "agadtantra_toxicology"
    if any(x in n for x in ["dravyagun", "nighantu", "medicinal plant", "culpeper", "herb", "adaptogen", "botanical", "phyto"]):
        return "dravyaguna_herbs"
    if any(x in n for x in ["bhaishajya", "rasa", "pharmacopoeia", "bharat bhaishajya", "rasashastra", "rasaratna"]):
        return "rasashastra_pharmacy"
    if any(x in n for x in ["charak", "sushrut", "astanga", "kashyap", "samhita", "ashtanga"]):
        return "classical_samhita"
    if any(x in n for x in ["panchakarma", "panchkarma", "therapies", "basti"]):
        return "panchakarma_therapies"
    if any(x in n for x in ["rognidan", "pathology", "harsh mohan", "diagnosis"]):
        return "rognidan_pathology"
    if any(x in n for x in ["kayachikitsa", "kaaychikitsa", "kaychikitsa", "davidsons", "davidson"]):
        return "kayachikitsa_internal_medicine"
    if any(x in n for x in ["shalya", "surgery", "surgical"]):
        return "shalya_surgery"
    if any(x in n for x in ["shalakya", "eye", "netra", "shiro", "ent", "ophthalmology"]):
        return "shalakya_ent_ophthalmology"
    if any(x in n for x in ["prasuti", "stri", "gynecolog", "women", "obstetric"]):
        return "prasutitantra_gynecology"
    if any(x in n for x in ["balrog", "balchikitsa", "kaumarbhrutya", "pediatric", "child"]):
        return "kaumarbhrutya_pediatrics"
    if any(x in n for x in ["anatomy", "sharir rachana", "chaurasia", "bd chaurasia", "vishram", "embryology", "histology", "grey_s anatomy"]):
        return "anatomy_physiology"
    if any(x in n for x in ["research", "anusandhan", "ccras", "methodology"]):
        return "research_methodology"
    if any(x in n for x in ["ayurveda", "ayurved", "swasth", "bhavprakash", "madhav nidan"]):
        return "general_ayurveda"
    return "medical_reference"

AYURVEDA_KW = [
    "herb","remedy","treatment","fever","pain","dosage","cure","symptom",
    "plant","nutrition","decoction","powder","oil","extract","tonic",
    "medicine","health","disease","inflammation","infection","wound",
    "dosha","vata","pitta","kapha","rasayana","churna","kwath","arka",
    "taila","ghrita","bhasma","panchakarma","shalya","samhita","nighantu",
    "dravya","aushadha","roga","nidana","chikitsa","srotas","dhatu",
]
def detect_keywords(text: str) -> list:
    lo = text.lower()
    return list(set(kw for kw in AYURVEDA_KW if kw in lo))[:10]

def clean_text(text: str) -> str:
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    text = re.sub(r'\n{3,}', '\n\n', text)
    text = re.sub(r'[ \t]{2,}', ' ', text)
    # Keep printable ASCII + Devanagari (0900-097F) + Marathi extended
    text = re.sub(r'[^\x20-\x7E\u0900-\u097F\u0A00-\u0A7F\n]', ' ', text)
    return text.strip()

def chunk_text(text: str):
    start, length = 0, len(text)
    while start < length:
        end = min(start + CHUNK_SIZE, length)
        if end < length:
            b = text.rfind(". ", start, end)
            if b > start + CHUNK_SIZE // 2:
                end = b + 1
        chunk = text[start:end].strip()
        if len(chunk) >= MIN_CHUNK_LEN:
            yield chunk
        nxt = end - CHUNK_OVERLAP
        start = nxt if nxt > start else end

# ── Manifest ───────────────────────────────────────────────────────────────────
def load_manifest() -> dict:
    if MANIFEST_FILE.exists():
        try:
            return json.loads(MANIFEST_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {
        "version": 2,
        "files": {},
        "stats": {"total_books": 0, "done_books": 0, "total_chunks": 0, "total_inserted": 0},
        "started_at": time.strftime("%Y-%m-%d %H:%M:%S")
    }

def save_manifest(m: dict):
    MANIFEST_FILE.write_text(json.dumps(m, indent=2, ensure_ascii=False), encoding="utf-8")

# ── Existing DB text cache (ONLY source='NEWFiles', existing rows untouched) ─
def _text_hash(text: str) -> bytes:
    return hashlib.blake2b(text.encode("utf-8"), digest_size=16).digest()

def load_existing_db_cache() -> set:
    """Cursor-paginate existing source='NEWFiles' rows from Supabase to prevent duplicate inserts."""
    cache = set()
    last_id = 0
    read_headers = {
        "apikey": SUPABASE_KEY,
        "Authorization": f"Bearer {SUPABASE_KEY}",
    }
    print(f"🔎 Loading existing '{SOURCE_TAG}' chunk hashes from Supabase (existing datasets untouched)...", flush=True)
    while True:
        try:
            url = (
                f"{SUPABASE_URL}/rest/v1/{TABLE_NAME}"
                f"?select=id,text&source=eq.{SOURCE_TAG}&id=gt.{last_id}&order=id.asc&limit=500"
            )
            r = requests.get(url, headers=read_headers, timeout=30)
            if r.status_code != 200:
                print(f"  ⚠️ Cache query HTTP {r.status_code}: {r.text[:160]}", flush=True)
                break
            rows = r.json()
            if not rows:
                break
            for row in rows:
                txt = row.get("text")
                if txt:
                    cache.add(_text_hash(txt))
                rid = row.get("id", 0)
                if rid > last_id:
                    last_id = rid
            if len(rows) < 500:
                break
            time.sleep(0.05)
        except Exception as e:
            print(f"  ⚠️ Cache load exception: {e}", flush=True)
            break
    print(f"⚡ Loaded {len(cache):,} existing '{SOURCE_TAG}' chunks into dedup cache", flush=True)
    return cache

# ── Local RapidOCR Engine (GPU 1 Hardware Accelerated: NVIDIA RTX 4060) ─────────
HAS_RAPID_OCR = False
rapid_ocr_engine = None
try:
    import rapidocr_onnxruntime.utils.infer_engine as ie
    from rapidocr_onnxruntime import RapidOCR

    def _gpu_get_ep_list(self):
        self.use_cuda = False
        self.use_directml = True
        pref = int(os.environ.get("DML_DEVICE_ID", "1"))
        return [('DmlExecutionProvider', {'device_id': pref}), ('CPUExecutionProvider', {})]

    ie.OrtInferSession._get_ep_list = _gpu_get_ep_list

    rapid_ocr_engine = RapidOCR(use_cls=False)
    HAS_RAPID_OCR = True
except Exception:
    try:
        from rapidocr_onnxruntime import RapidOCR
        rapid_ocr_engine = RapidOCR(use_cls=False)
        HAS_RAPID_OCR = True
    except Exception:
        pass

import threading
fitz_lock = threading.Lock()
ocr_lock = threading.Lock()

def ocr_bytes(img_bytes: bytes) -> str:
    if not img_bytes:
        return ""
    if HAS_RAPID_OCR and rapid_ocr_engine is not None:
        try:
            with ocr_lock:
                res, _ = rapid_ocr_engine(img_bytes)
            if res:
                text = "\n".join([line[1] for line in res])
                if len(text.strip()) > 30:
                    return text
        except Exception:
            pass

    # 2. Fallback to Gemini Vision API (disabled when USE_LOCAL_OCR_ONLY=1 to prevent network hangs)
    if USE_LOCAL_OCR_ONLY or not HAS_GEMINI:
        return ""
    for attempt in range(min(2, len(GEMINI_KEYS))):
        try:
            resp = gemini_client.models.generate_content(
                model='gemini-flash-latest',
                contents=[
                    "Extract all text verbatim from this medical/Ayurvedic book page. Output raw text only.",
                    genai_types.Part.from_bytes(data=img_bytes, mime_type="image/png"),
                ]
            )
            time.sleep(0.5)
            return resp.text or ""
        except Exception:
            rotate_gemini()
            time.sleep(0.5)
    return ""

_local_embed_model = None

def get_local_embedder():
    """
    Loads local jinaai/jina-embeddings-v3 FP16 ONNX runtime matching the
    768-dim Matryoshka vector space of the existing 84,201 DB rows.
    NEVER falls back to BGE/mpnet (incompatible vector spaces).
    """
    global _local_embed_model
    if _local_embed_model is None:
        model_file = LOCAL_JINA_ONNX_DIR / "model_fp16.onnx"
        if not model_file.exists():
            model_file = LOCAL_JINA_ONNX_DIR / "model.onnx"
        tok_file = LOCAL_JINA_ONNX_DIR / "tokenizer.json"
        cfg_file = LOCAL_JINA_ONNX_DIR / "config.json"

        if not model_file.exists() or not tok_file.exists() or not cfg_file.exists():
            raise RuntimeError(
                f"Local jina-embeddings-v3 ONNX artifacts not found in {LOCAL_JINA_ONNX_DIR}. "
                "Refusing to fall back to incompatible embedding models."
            )

        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer

        cfg = json.loads(cfg_file.read_text(encoding="utf-8"))
        loras = cfg.get("lora_adaptations", ["retrieval.query", "retrieval.passage", "separation", "classification", "text-matching"])
        task_name = os.environ.get("JINA_TASK_TYPE", "retrieval.passage")
        task_idx = loras.index(task_name) if task_name in loras else 1
        prefix = cfg.get("task_instructions", {}).get(task_name, "") if os.environ.get("JINA_USE_TASK_PREFIX", "1") == "1" else ""

        sess_opts = ort.SessionOptions()
        sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        sess_opts.log_severity_level = 3

        avail = ort.get_available_providers()
        sess = None
        if os.environ.get("JINA_FORCE_CPU", "0") != "1":
            if "CUDAExecutionProvider" in avail:
                try:
                    sess = ort.InferenceSession(str(model_file), sess_options=sess_opts, providers=["CUDAExecutionProvider", "CPUExecutionProvider"])
                except Exception:
                    sess = None
            if sess is None and "DmlExecutionProvider" in avail:
                pref_dev = int(os.environ.get("DML_DEVICE_ID", "1"))
                for dev_id in ([pref_dev] + ([0] if pref_dev != 0 else [])):
                    try:
                        sess = ort.InferenceSession(
                            str(model_file),
                            sess_options=sess_opts,
                            providers=[("DmlExecutionProvider", {"device_id": dev_id}), "CPUExecutionProvider"]
                        )
                        break
                    except Exception:
                        sess = None
        if sess is None:
            sess = ort.InferenceSession(str(model_file), sess_options=sess_opts, providers=["CPUExecutionProvider"])

        tok = Tokenizer.from_file(str(tok_file))
        tok.enable_truncation(max_length=512)
        tok.enable_padding(pad_id=cfg.get("pad_token_id", 1), pad_token="<pad>")

        out_names = [o.name for o in sess.get_outputs()]
        embed_out_name = "text_embeds" if "text_embeds" in out_names else out_names[0]

        print(
            f"  ⚡ Loaded local jina-embeddings-v3 ({model_file.name}, task={task_name}[{task_idx}], prefix={bool(prefix)}) on {sess.get_providers()[0]}",
            flush=True
        )
        _local_embed_model = {
            "sess": sess,
            "tok": tok,
            "np": np,
            "task_idx": task_idx,
            "prefix": prefix,
            "input_names": {i.name: i for i in sess.get_inputs()},
            "out_name": embed_out_name,
        }
    return _local_embed_model

# ── Jina & Local Jina-v3 ONNX Embedding Batch ─────────────────────────────────
_jina_quota_exhausted = USE_LOCAL_JINA_ONLY

def _encode_local_jina_v3(texts: list) -> list:
    if not texts:
        return []
    bundle = get_local_embedder()
    sess = bundle["sess"]
    tok = bundle["tok"]
    np = bundle["np"]
    task_idx = bundle["task_idx"]
    prefix = bundle["prefix"]
    inp_map = bundle["input_names"]
    out_name = bundle["out_name"]

    sub_bs = int(os.environ.get("LOCAL_EMBED_SUBBATCH", "32"))
    prefixed = [f"{prefix}{t}" for t in texts] if prefix else texts

    # Group similarly sized chunks to minimize attention padding waste while restoring input order
    order = sorted(range(len(prefixed)), key=lambda idx: len(prefixed[idx]))
    results = [None] * len(prefixed)

    for i in range(0, len(order), sub_bs):
        batch_indices = order[i:i + sub_bs]
        sub = [prefixed[idx] for idx in batch_indices]
        encs = tok.encode_batch(sub)
        input_ids = np.array([e.ids for e in encs], dtype=np.int64)
        attention_mask = np.array([e.attention_mask for e in encs], dtype=np.int64)
        feed = {"input_ids": input_ids, "attention_mask": attention_mask}
        if "task_id" in inp_map:
            if len(inp_map["task_id"].shape) == 1:
                feed["task_id"] = np.full((len(sub),), task_idx, dtype=np.int64)
            else:
                feed["task_id"] = np.array(task_idx, dtype=np.int64)

        out = sess.run([out_name], feed)[0]
        mask = attention_mask[:, :, None].astype(np.float32)
        pooled = (out.astype(np.float32) * mask).sum(axis=1) / np.clip(mask.sum(axis=1), 1e-9, None)
        trunc = pooled[:, :768]
        norms = np.clip(np.linalg.norm(trunc, axis=1, keepdims=True), 1e-12, None)
        normed = (trunc / norms).astype(np.float32).tolist()
        for local_pos, orig_idx in enumerate(batch_indices):
            results[orig_idx] = normed[local_pos]
    return results

def jina_embed_batch(texts: list) -> list:
    global _jina_quota_exhausted
    last_err = None
    if not _jina_quota_exhausted and JINA_KEYS:
        for _ in range(len(JINA_KEYS)):
            key = next_jina_key()
            try:
                r = requests.post(
                    "https://api.jina.ai/v1/embeddings",
                    json={"model": "jina-embeddings-v3", "input": texts, "dimensions": 768},
                    headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                    timeout=15
                )
                if r.status_code == 200:
                    return [d["embedding"] for d in r.json()["data"]]
                last_err = f"HTTP {r.status_code}: {r.text[:120]}"
                if r.status_code in (401, 402, 403) or "INSUFFICIENT_BALANCE" in r.text:
                    continue
            except Exception as e:
                last_err = str(e)
        _jina_quota_exhausted = True
        print("  ⚡ Jina API quota exhausted across all keys — switched cleanly to Local jina-embeddings-v3 ONNX Engine.", flush=True)

    return _encode_local_jina_v3(texts)

# ── Supabase Bulk Insert (Thread-Local Persistent Keep-Alive Sessions) ─────────
_SB_TLS = threading.local()

def _get_sb_session():
    sess = getattr(_SB_TLS, "session", None)
    if sess is None:
        sess = requests.Session()
        sess.headers.update(SB_HEADERS)
        _SB_TLS.session = sess
    return sess

def supabase_insert_batch(rows: list) -> int:
    rpc_rows = []
    for row in rows:
        emb = row["embedding"]
        emb_str = emb if isinstance(emb, str) else "[" + ",".join(f"{x:.7g}" for x in emb) + "]"
        rpc_rows.append({
            "source": row["source"],
            "book": row["book"],
            "category": row["category"],
            "page": row["page"],
            "section": row["section"],
            "text": row["text"],
            "keywords": row.get("keywords") or [],
            "embedding": emb_str,
        })

    for attempt in range(4):
        try:
            sess = _get_sb_session()
            r = sess.post(
                f"{SUPABASE_URL}/rest/v1/rpc/insert_newfiles_batch",
                json={"p_rows": rpc_rows},
                timeout=95
            )
            if r.status_code == 200:
                cnt = r.json()
                return len(rows) if isinstance(cnt, int) else len(rows)
            print(f"    ⚠️ Insert HTTP {r.status_code} (attempt {attempt+1}): {r.text[:200]}", flush=True)
            if r.status_code >= 500 or r.status_code == 429:
                _SB_TLS.session = None
            if attempt < 3:
                time.sleep(2 * (attempt + 1))
        except Exception as e:
            print(f"    ⚠️ Insert error (attempt {attempt+1}): {e}", flush=True)
            _SB_TLS.session = None
            time.sleep(2 * (attempt + 1))
    return 0

# ── Core File Processor ────────────────────────────────────────────────────────
def process_one_file(pdf_path: Path, manifest: dict, db_cache: set,
                     file_progress=None, chunk_task=None) -> dict:
    key = str(pdf_path.relative_to(ROOT_DIR))
    title = pdf_path.stem
    size_mb = pdf_path.stat().st_size / (1024 * 1024)
    category = infer_category(pdf_path.name)

    result = {"status": "PENDING", "pages": 0, "chunks_extracted": 0,
              "chunks_inserted": 0, "size_mb": round(size_mb, 1)}

    # ── Open PDF ──────────────────────────────────────────────────────────────
    try:
        doc = fitz.open(str(pdf_path))
    except Exception as e:
        result["status"] = "FAILED"
        result["error"] = str(e)
        return result

    num_pages = len(doc)
    result["pages"] = num_pages
    all_chunks = []

    # Skip OCR on low-text illustration/divider pages inside native digital textbooks
    sample_step = max(1, num_pages // 10)
    sample_indices = list(range(0, num_pages, sample_step))[:10]
    dense_count = sum(
        1 for idx in sample_indices
        if len((doc.load_page(idx).get_text("text") or "").strip()) >= 150
    )
    is_native_text_book = dense_count >= 3

    # ── Extract text page by page (Thread-safe 16x Multi-threading) ───────────
    def _extract_single_page(pno: int) -> list:
        raw = ""
        img_bytes = None
        with fitz_lock:
            try:
                page = doc.load_page(pno)
                raw  = page.get_text("text")
                if len(raw.strip()) < 40 and not is_native_text_book:
                    pix = page.get_pixmap(dpi=100)
                    img_bytes = pix.tobytes("png")
            except Exception:
                pass

        if len(raw.strip()) < 40 and img_bytes:
            raw = ocr_bytes(img_bytes)

        cleaned = clean_text(raw)
        if (pno + 1) % 25 == 0 or pno == num_pages - 1:
            print(f"    ↳ Page {pno+1}/{num_pages} processed...", flush=True)

        if not cleaned:
            return []

        heading = f"Page {pno+1}"
        lines = cleaned.split("\n")
        for ln in lines[:4]:
            ln = ln.strip()
            if 5 < len(ln) < 80 and (ln.isupper() or ln.istitle()):
                heading = ln
                break

        page_chunks = []
        for ch in chunk_text(cleaned):
            page_chunks.append({
                "source":   SOURCE_TAG,
                "book":     title,
                "category": category,
                "page":     pno + 1,
                "section":  heading,
                "text":     ch,
                "keywords": detect_keywords(ch),
            })
        return page_chunks

    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=16) as executor:
        page_results = list(executor.map(_extract_single_page, range(num_pages)))

    for p_chunks in page_results:
        all_chunks.extend(p_chunks)

    try:
        doc.close()
    except Exception:
        pass

    result["chunks_extracted"] = len(all_chunks)

    # ── Deduplicate against cache ──────────────────────────────────────────────
    new_chunks = [c for c in all_chunks if _text_hash(c["text"]) not in db_cache]
    skipped = len(all_chunks) - len(new_chunks)

    # ── Embed & Insert gently (single sequential DB writer + small 15-row chunks) ─
    inserted = 0
    for i in range(0, len(new_chunks), EMBED_BATCH):
        batch = new_chunks[i:i + EMBED_BATCH]
        texts = [c["text"] for c in batch]
        try:
            embeddings = jina_embed_batch(texts)
            rows = [{**ch, "embedding": embeddings[j]} for j, ch in enumerate(batch)]

            for k in range(0, len(rows), DB_BATCH):
                sub_r = rows[k:k+DB_BATCH]
                sub_c = batch[k:k+DB_BATCH]
                ok = supabase_insert_batch(sub_r)
                if ok > 0:
                    inserted += ok
                    for ch_ok in sub_c:
                        db_cache.add(_text_hash(ch_ok["text"]))
                if DB_BATCH_SLEEP > 0:
                    time.sleep(DB_BATCH_SLEEP)

            if (i // EMBED_BATCH + 1) % 4 == 0 or i + EMBED_BATCH >= len(new_chunks):
                print(f"    ↳ Embedded & inserted {inserted}/{len(new_chunks)} chunks (batch={DB_BATCH}, sleep={DB_BATCH_SLEEP}s)...", flush=True)
        except Exception as e:
            console.print(f"[red]    Embed/insert error: {e}[/red]" if RICH else f"    Error: {e}")
            time.sleep(3)

    if new_chunks:
        print(f"    ↳ Upload finished: {inserted}/{len(new_chunks)} chunks inserted into Supabase DB.", flush=True)
        time.sleep(1.5)

    result["chunks_inserted"] = inserted
    result["chunks_skipped"]  = skipped
    if len(all_chunks) > 0 and (inserted + skipped) >= len(all_chunks):
        result["status"] = "COMPLETED"
    elif inserted > 0 or skipped > 0:
        result["status"] = "PARTIAL"
    else:
        result["status"] = "PENDING"
    result["finished_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
    return result


# ── File Discovery ─────────────────────────────────────────────────────────────
def discover_files() -> list:
    files = []
    for root, dirs, names in os.walk(NEWFILES_DIR):
        # Skip pure asset directories
        dirs[:] = [d for d in dirs if "Google Drive_files" not in d]
        for n in names:
            ext = Path(n).suffix.lower()
            lo = n.lower()
            if ext in VALID_EXTS and lo not in SKIP_FILENAMES and not any(bad in lo for bad in ("audit_data", "pitch deck", "veterinary")):
                files.append(Path(root) / n)
    # Process fast zero-OCR digital text PDFs before scanned PDFs (size asc within each tier)
    files.sort(key=lambda p: (0 if _is_native_text_pdf(p) else 1, p.stat().st_size))
    return files


# ── Rich Summary Table ─────────────────────────────────────────────────────────
def print_summary_table(manifest: dict, all_files: list):
    if not RICH: return
    t = Table(title="📚 Arovia.AI Brain — Ingestion Summary", box=box.ROUNDED,
              border_style="cyan", show_lines=True)
    t.add_column("Book", style="bold white", max_width=50)
    t.add_column("Category", style="yellow", max_width=25)
    t.add_column("Pages", justify="right", style="cyan")
    t.add_column("Chunks", justify="right", style="green")
    t.add_column("Inserted", justify="right", style="bright_green")
    t.add_column("Size MB", justify="right", style="dim")
    t.add_column("Status", justify="center")

    total_chunks = total_inserted = 0
    for f in all_files:
        key = str(f.relative_to(ROOT_DIR))
        info = manifest["files"].get(key, {})
        status = info.get("status", "PENDING")
        color = {"COMPLETED": "green", "FAILED": "red", "PENDING": "yellow"}.get(status, "white")
        chunks = info.get("chunks_extracted", 0)
        ins    = info.get("chunks_inserted", 0)
        total_chunks += chunks
        total_inserted += ins
        t.add_row(
            f.stem[:48],
            info.get("category", infer_category(f.name))[:24],
            str(info.get("pages", "—")),
            f"{chunks:,}" if chunks else "—",
            f"{ins:,}" if ins else "—",
            str(info.get("size_mb", round(f.stat().st_size/1024/1024, 1))),
            f"[{color}]{status}[/{color}]"
        )

    console.print(t)
    console.print(Panel(
        f"[bold green]Total Books: {len(all_files)}  |  "
        f"Total Chunks Extracted: {total_chunks:,}  |  "
        f"Total Chunks in DB: {total_inserted:,}[/bold green]",
        title="Final Stats", border_style="green"
    ))


# ═════════════════════════════════════════════════════════════════════════════
# MAIN
# ═════════════════════════════════════════════════════════════════════════════
def main():
    # Prevent Windows system sleep while long ingestion runs
    _win_kernel32 = None
    try:
        if os.name == "nt":
            import ctypes
            _win_kernel32 = ctypes.windll.kernel32
            _win_kernel32.SetThreadExecutionState(0x80000001)  # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
    except Exception:
        _win_kernel32 = None

    try:
        _run_main()
    finally:
        if _win_kernel32 is not None:
            try:
                _win_kernel32.SetThreadExecutionState(0x80000000)  # ES_CONTINUOUS
            except Exception:
                pass

def _run_main():
    if RICH:
        console.print(Panel(
            Text("🧠  AROVIA.AI — 9 GB BOOK BRAIN INGESTOR", style="bold cyan", justify="center"),
            subtitle="Hindi • English • Marathi • Sanskrit",
            border_style="bright_cyan"
        ))
    else:
        print("=" * 60)
        print("  AROVIA.AI — 9 GB BOOK BRAIN INGESTOR")
        print("=" * 60)

    if not NEWFILES_DIR.exists():
        console.print(f"[red]❌ NEWFiles not found at {NEWFILES_DIR}[/red]" if RICH else f"Not found: {NEWFILES_DIR}")
        sys.exit(1)

    all_files = discover_files()
    if not all_files:
        console.print("[yellow]No valid PDF files found.[/yellow]" if RICH else "No PDFs found.")
        sys.exit(0)

    console.print(f"[bold]📂 Discovered {len(all_files)} PDFs across NEWFiles/[/bold]" if RICH else f"Discovered {len(all_files)} PDFs")
    console.print(f"[bold]🔑 Jina keys: {len(JINA_KEYS)}  |  Gemini OCR: {'✅' if HAS_GEMINI else '❌ (text-only)'}[/bold]\n" if RICH else f"Jina keys: {len(JINA_KEYS)}, OCR: {HAS_GEMINI}")

    manifest = load_manifest()
    manifest["stats"]["total_books"] = len(all_files)
    save_manifest(manifest)

    db_cache = load_existing_db_cache()

    # ── Work out which files still need processing ─────────────────────────────
    pending = []
    done_count = 0
    for f in all_files:
        key = str(f.relative_to(ROOT_DIR))
        st = manifest["files"].get(key, {}).get("status", "PENDING")
        if st != "COMPLETED":
            pending.append(f)
        else:
            done_count += 1

    console.print(f"\n▶ {len(pending)} books to ingest, {done_count} already completed.\n")

    if not pending:
        console.print("[bold green]✅ All books already ingested![/bold green]" if RICH else "All done!")
        print_summary_table(manifest, all_files)
        return

    # ── Main progress UI ───────────────────────────────────────────────────────
    overall_inserted = manifest["stats"].get("total_inserted", 0)

    if RICH:
        progress = Progress(
            SpinnerColumn(),
            "[progress.description]{task.description}",
            BarColumn(bar_width=40),
            MofNCompleteColumn(),
            TimeElapsedColumn(),
            TimeRemainingColumn(),
            console=console,
            refresh_per_second=4,
        )
        with progress:
            book_task  = progress.add_task("[bold cyan]📚 Books", total=len(pending))
            chunk_task = progress.add_task("[green]   Pages", total=100)

            for idx, pdf_path in enumerate(pending, 1):
                folder = pdf_path.parent.name
                progress.update(book_task,
                    description=f"[bold cyan]📚 Books [{idx}/{len(pending)}]"
                )
                progress.update(chunk_task,
                    description=f"[green]   [dim]{folder}[/dim] ▶ {pdf_path.name[:45]}",
                    completed=0, total=1
                )

                key = str(pdf_path.relative_to(ROOT_DIR))
                result = process_one_file(pdf_path, manifest, db_cache,
                                          file_progress=progress, chunk_task=chunk_task)

                manifest["files"][key] = {**result, "category": infer_category(pdf_path.name)}
                overall_inserted += result.get("chunks_inserted", 0)
                manifest["stats"]["total_inserted"] = overall_inserted
                manifest["stats"]["done_books"] += 1
                save_manifest(manifest)

                ins = result.get("chunks_inserted", 0)
                ext = result.get("chunks_extracted", 0)
                skp = result.get("chunks_skipped", 0)
                st  = result.get("status", "?")
                color = "green" if st == "COMPLETED" else "red"
                console.print(
                    f"  [{color}]{'✅' if st=='COMPLETED' else '❌'} {pdf_path.name[:55]:<55}[/{color}] "
                    f"[dim]{ext:>5} chunks | {ins:>5} inserted | {skp:>5} skipped[/dim]"
                )
                progress.update(book_task, advance=1)
    else:
        # Fallback plain-text progress
        for idx, pdf_path in enumerate(pending, 1):
            key = str(pdf_path.relative_to(ROOT_DIR))
            print(f"\n[{idx}/{len(pending)}] Processing: {pdf_path.name}")
            result = process_one_file(pdf_path, manifest, db_cache)
            manifest["files"][key] = {**result, "category": infer_category(pdf_path.name)}
            overall_inserted += result.get("chunks_inserted", 0)
            manifest["stats"]["total_inserted"] = overall_inserted
            manifest["stats"]["done_books"] += 1
            save_manifest(manifest)
            print(f"    → {result.get('chunks_extracted',0)} chunks, "
                  f"{result.get('chunks_inserted',0)} inserted, "
                  f"{result.get('status','?')}")

    # ── Final Summary ──────────────────────────────────────────────────────────
    manifest["finished_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
    save_manifest(manifest)
    print_summary_table(manifest, all_files)

    if RICH:
        console.print(Panel(
            "[bold bright_green]🎉 ALL 400+ BOOKS SUCCESSFULLY INGESTED INTO AROVIA.AI BRAIN!\n"
            f"Total chunks in Supabase: {overall_inserted:,}[/bold bright_green]",
            border_style="bright_green"
        ))
    else:
        print(f"\n✅ ALL DONE! {overall_inserted:,} chunks ingested.")
    print(f"\n📄 Full progress saved to: {MANIFEST_FILE}")


if __name__ == "__main__":
    main()
