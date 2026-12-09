import urllib.request
import urllib.error

supabase_url = ""
anon_key = ""
with open(".env.local", "r", encoding="utf-8") as f:
    for line in f:
        if line.startswith("NEXT_PUBLIC_SUPABASE_URL="):
            supabase_url = line.split("=", 1)[1].strip().strip('"').strip("'").rstrip("/")
        elif line.startswith("NEXT_PUBLIC_SUPABASE_ANON_KEY="):
            anon_key = line.split("=", 1)[1].strip().strip('"').strip("'")

if not supabase_url or not anon_key:
    raise SystemExit("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local")

req = urllib.request.Request(
    f"{supabase_url}/rest/v1/profiles?select=count",
    headers={"apikey": anon_key, "Authorization": f"Bearer {anon_key}"}
)
try:
    with urllib.request.urlopen(req) as resp:
        print("REST API status:", resp.status, resp.read().decode())
except urllib.error.HTTPError as e:
    print("HTTPError:", e.code, e.read().decode())
except Exception as e:
    print("Error:", e)
