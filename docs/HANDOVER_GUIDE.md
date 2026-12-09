# Arovia.AI — Maintainer Handover & 10-Intern Operations Guide

This guide is for the **project owner / tech lead** handing over the repository to a team of **10 interns**. It covers security remediation, repository sharing, branch/CI guardrails, exact least-privilege access controls across every tool, and team pod organization.

---

## Part 1 — Immediate Pre-Handover Security Checklist (Do This BEFORE Inviting Interns)

During the handover audit of this repository, several sensitive items were removed from Git tracking and hardcoded scripts were refactored to read environment variables. However, **prior commits in Git history still contain those older values**. Complete these actions before giving anyone `git clone` access:

### 1. Rotate Exposed Credentials
Rotate the following immediately:
- **Supabase Database Password:** Earlier revisions of scripts in `scripts/` contained a hardcoded Postgres password. Reset it in **Supabase Dashboard → Project Settings → Database → Reset database password**.
- **Test / Admin Account Passwords:** `.test-credentials.md` (now untracked and gitignored) previously lived in Git history with login passwords for test/admin accounts. Change passwords for those Supabase Auth accounts.
- **API Keys:** If any personal `.env.local` keys were ever shared or reused, rotate them (`SUPABASE_SERVICE_ROLE_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `JINA_API_KEY`).

### 2. Clean Git History (Strongly Recommended)
Even after untrackng `.test-credentials.md` and `.helm-diag/` (360 diagnostic logs containing user emails) and fixing `scripts/`, `git log -p` can still view old commits. Choose **one** of these two options before adding 10 interns:

- **Option A — Clean Handover Mirror / Orphan Commit (Simplest & Safest):**
  1. Keep your existing private repo as an archived founder backup.
  2. Create a new private repo (e.g., `arovia-ai-app` under a GitHub Organization) and push a clean initial snapshot from your sanitized `master`:
     ```bash
     git checkout --orphan handover-clean
     git commit -m "chore: initial sanitized handover baseline"
     git push <new-origin> handover-clean:master
     ```
- **Option B — Rewrite History with `git filter-repo` (Keeps commit history, purges sensitive files):**
  - Requires force-pushing `master` (`git push --force`) after removing `.test-credentials.md`, `.helm-diag/`, and scrubbing old password strings via `git filter-repo`.

### 3. Known Auth Hardening Note (Do Not Rely on Middleware Alone)
- `src/middleware.ts` checks `user.user_metadata?.role` for page routing, and `supabase/migrations/fix_handle_new_user_trigger.sql` / `20260202_fix_google_signup_trigger.sql` previously trusted `raw_user_meta_data->>'role'` on signup.
- **Why this matters:** Any admin/doctor API route MUST verify `profiles.role` from the database server-side (as `src/app/api/admin/stats/route.ts` already does) and never rely solely on `user_metadata` or `middleware.ts`. Harden `handle_new_user()` before public launch so signups cannot self-assign `admin`.

---

## Part 2 — How to Share the Repository (GitHub Setup)

### 1. Use a GitHub Organization (Recommended for 10 Devs)
Using a GitHub Organization (free Team tier supports private repos & teams) is cleaner than a personal repo because you can manage all 10 interns in a single team (`@interns`) and revoke access instantly when the internship ends.

### 2. Assign the Right GitHub Role
- Add all 10 interns as **Write** collaborators (or via an `@interns` team with **Write** permission).
- **Do NOT grant Admin or Maintain** to interns (prevents deleting the repo, disabling branch protection, editing CI secrets, or force-pushing `master`).
- Keep **@JatinMakhija-10** (and at most 1–2 trusted senior leads) as **Admin**.

### 3. Enable Branch Protection / Ruleset on `master`
Go to **GitHub Repo → Settings → Rules → Rulesets** (or **Branches → Add branch protection rule** for `master`) and enable:
- [x] **Require a pull request before merging**
  - [x] Required approvals: **1** (or **2** if pairing senior + intern review)
  - [x] **Dismiss stale pull request approvals when new commits are pushed**
  - [x] **Require review from Code Owners** *(uses `.github/CODEOWNERS` already added to the repo)*
- [x] **Require status checks to pass before merging**
  - [x] Require branches to be up to date before merging
  - [x] Add required checks from `.github/workflows/ci.yml`:
    - `Secret & File Hygiene`
    - `Lint, Typecheck, Test & Build`
- [x] **Require conversation resolution before merging**
- [x] **Do not allow bypassing the above settings** (recommended even for admins except emergencies)
- [x] **Block force pushes** and **Restrict deletions**

### 4. Enable GitHub Secret Scanning & Push Protection
Go to **Settings → Code security**:
- [x] Enable **Secret scanning**
- [x] Enable **Push protection** (automatically blocks `git push` if an intern accidentally leaves an API key in code)

---

## Part 3 — Access Control Matrix (What Access to Give to Interns)

Follow the **Principle of Least Privilege**: interns only get access to Staging/Dev resources needed to build and test features—never Production databases, production user/health data, or uncapped billing keys.

| System / Resource | Lead / Founder | All 10 Interns | Why & Guardrails |
| :--- | :--- | :--- | :--- |
| **GitHub Repo** | Admin | **Write** (PRs only) | Branch protection blocks direct pushes to `master`; `CODEOWNERS` blocks unreviewed edits to clinical/auth/DB code |
| **Supabase (Production)** | Owner / Admin | **NO ACCESS** | Contains real PII/PHI (`profiles`, `consultations`, `user_medical_facts`). Never share Prod URL/keys or `SUPABASE_SERVICE_ROLE_KEY` |
| **Supabase (Staging / Dev)** | Owner / Admin | **Read-Only Dashboard** or **URL + Anon Key only** | Spin up a dedicated `arovia-staging` Supabase project seeded with synthetic data. Give interns only `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` (and staging `SUPABASE_SERVICE_ROLE_KEY` only to the 1–2 interns working on server API routes, if needed) |
| **Vercel (Production)** | Owner / Admin | **NO Prod Env / Deploy Control** | Interns can view PR Preview URLs (via GitHub PR comments) or get `Viewer` role at most—never `Developer`/`Owner` access to Prod env vars or domain settings |
| **AI API Keys (OpenRouter, Groq, Gemini, Jina)** | Master Billing Admin | **Dedicated Dev Key(s) with Hard Spend Caps** | Create separate **Dev** keys on OpenRouter/Groq/Gemini with **$5–$10/month hard spending limits** (or 1 key per pod). Never give uncapped Production keys |
| **Sentry** | Admin | **Member / Issue Viewer** (optional) | Useful for debugging staging errors; confirm `send_default_pii=False` stays enforced |
| **Payments / Pharmacy (`AROVIA_PHARMACY_*`, Stripe/Razorpay)** | Owner | **NO ACCESS** (use mocked fallback) | Leave pharmacy/payment vars blank locally so mock adapters run safely |
| **Admin Portal (`/admin`)** | Production Admin | **Staging Test Admin Only** | Give test accounts on Staging only—never Production admin login credentials |

---

## Part 4 — Structuring the 10-Person Team Without Merge Chaos

If 10 people edit the same files simultaneously, you will get constant merge conflicts and regressions. Every contributor and AI assistant is bound by [`.agents/rules/arovia-team-and-safety-rules.md`](../.agents/rules/arovia-team-and-safety-rules.md) (mirrored in `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`, `.windsurfrules`, and `.github/copilot-instructions.md`):

### 1. UI / UX Track (2 People)
- **Joyit — Lead UI/UX Designer:** Owns user journeys (onboarding, symptom chat, health-sync, PDF report layout, Phase 2 Doctor Portal mockups), Figma specs, mobile responsiveness, and accessibility.
- **Hemanya — UI/UX ↔ Frontend Bridge:** Co-designs with Joyit and translates Figma into React, Tailwind CSS, Radix UI, Framer Motion, and chat widgets alongside Christo.

### 2. Engineering Track (5 Core Engineers + Bridges)
- **Christo — Frontend & Dashboard Lead:** `src/app/dashboard/`, `src/components/`, `src/hooks/`, `src/stores/`, interactive chat widgets, Health Sync UI, PDF export UI, and Phase 1/2 UI gating.
- **Apoorva — AI Chat, Dialogue State & Safety Lead:** `src/app/api/chat/`, `src/lib/diagnosis/dialogue/` (`ConversationIntakeState`, `SymptomQuestionSchemas`, `NextQuestionSelector`), `src/lib/safety/`, `src/lib/prompts/`, and LLM routing.
- **Prasoon — Diagnosis Math, Persona & Wearables Lead:** `src/lib/diagnosis/advanced/` (`MCMCEngine`, `PersonaEngine`, `ClinicalDecisionRules`), `src/lib/diagnosis/orchestrator.ts`, `src/lib/diagnosis/ddi/`, `src/app/api/diagnose/`, and `src/lib/health/` (`healthSyncEngine.ts`).
- **Shanil — Backend, Database, Auth & Infra Lead:** `supabase/`, `src/middleware.ts`, `src/lib/rbac.ts`, `src/lib/supabase*.ts`, `backend/` (Python FastAPI + Resend), and `src/app/api/account|billing|credits|admin/`.
- **Saksham — RAG Knowledge, Ingestion & QA/CI Lead:** `src/lib/rag/`, `src/lib/ai/jina.ts`, `scripts/`, `src/lib/diagnosis/testing/`, `e2e/`, `vitest.config.ts`, and `.github/`.

### 3. Research & Clinical Content Track (3 People)
- **Sanidh — Research ↔ Tech / QA Bridge:** Runs 18-persona simulations, 0–4 turn-quality scoring (`QualityScoringEngine`), and `npm run eval:rag`; translates clinical findings into schema/prompt updates with Apoorva and Saksham.
- **Shruti — Clinical Safety & Triage Research:** Reviews P1/P2/P3 symptom schemas, emergency red-flag triggers, medical disclaimers, and DDI edge cases.
- **Sukhada — Ayurveda, Homeopathy & Wellness Content Research:** Audits Boericke homeopathy chunks, classical Ayurvedic logic (Prakriti/Vikriti/Agni), Indian home remedies (*nuskhe*), and educational Learn cards.

### Weekly Lead Cadence (15 min/day keeps 10 interns productive)
- Assign small, isolated GitHub Issues (< 1–2 days each) instead of vague multi-week tasks.
- Require every PR to stay under ~400 lines and include screenshots for UI changes.
- Merge PRs daily in small batches so branches never drift far from `master`.
- Keep **`.github/CODEOWNERS`**, **`src/lib/diagnosis/`**, **`src/lib/safety/`**, and **`supabase/migrations/`** strictly gated behind your personal review.
