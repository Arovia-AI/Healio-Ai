import os
import urllib.request
import urllib.error
import socket
from urllib.parse import urlparse
from dotenv import load_dotenv

load_dotenv(".env.local")
project_ref = os.getenv("SUPABASE_PROJECT_REF") or (urlparse(os.getenv("NEXT_PUBLIC_SUPABASE_URL", "")).hostname or "").split(".")[0]
if not project_ref:
    raise SystemExit("Missing SUPABASE_PROJECT_REF or NEXT_PUBLIC_SUPABASE_URL in .env.local")

# Test 1: HTTP to Supabase REST API
print("=== Test 1: HTTPS to Supabase REST API ===")
try:
    req = urllib.request.Request(f"https://{project_ref}.supabase.co/rest/v1/")
    with urllib.request.urlopen(req, timeout=10) as resp:
        print(f"Status: {resp.status}")
except urllib.error.HTTPError as e:
    print(f"HTTP {e.code}: {e.read().decode()[:200]}")
except Exception as e:
    print(f"Error: {e}")

# Test 2: Direct DB host DNS
print(f"\n=== Test 2: DNS for db.{project_ref}.supabase.co ===")
try:
    results = socket.getaddrinfo(f"db.{project_ref}.supabase.co", 5432)
    for r in results:
        print(f"  {r[0].name} -> {r[4]}")
except Exception as e:
    print(f"DNS failed: {e}")

# Test 3: Pooler host DNS
print("\n=== Test 3: DNS for aws-0-ap-south-1.pooler.supabase.com ===")
try:
    results = socket.getaddrinfo("aws-0-ap-south-1.pooler.supabase.com", 6543)
    for r in results:
        print(f"  {r[0].name} -> {r[4]}")
except Exception as e:
    print(f"DNS failed: {e}")

# Test 4: TCP connect to pooler
print("\n=== Test 4: TCP connect to pooler ===")
try:
    s = socket.create_connection(("aws-0-ap-south-1.pooler.supabase.com", 6543), timeout=10)
    print(f"Connected to pooler!")
    s.close()
except Exception as e:
    print(f"TCP connect failed: {e}")
