# Arovia.AI — Where Science Meets Soul

**Arovia.AI** is an integrative AI health companion built with Next.js 16 (App Router, React 19), TypeScript, Tailwind CSS v4, and Supabase (PostgreSQL + `pgvector`), paired with an optional FastAPI microservice (`backend/`). It combines deterministic Bayesian MCMC diagnostic reasoning and sub-200ms emergency safety triage with Ayurvedic (`Prakriti` / `Vikriti`) and Homeopathic RAG knowledge bases, doctor consultation workflows, and admin observability.

---

## Tech Stack

- **Frontend & API:** Next.js 16 (`src/app/`), React 19, TypeScript, Tailwind CSS v4, Radix UI, Framer Motion, Zustand, React Query
- **Clinical & Safety Core:** Pure TypeScript Bayesian MCMC engine, Drug-Drug Interaction (DDI) filter, and Red-Flag emergency detector (`src/lib/diagnosis/`, `src/lib/safety/`)
- **Database & Auth:** Supabase (PostgreSQL, Row-Level Security, `pgvector` embeddings, Supabase Auth SSR)
- **AI / RAG:** OpenRouter, Groq, Google Gemini, Jina embeddings (`src/lib/ai/`, `src/lib/rag/`)
- **Testing & Quality:** ESLint (`eslint-config-next`), TypeScript (`tsc --noEmit`), Vitest (`src/**/*.test.ts(x)`), Playwright (`e2e/`)
- **Optional Python Backend:** FastAPI (`backend/main.py`) for file upload/rate-limited helpers and email notifications

---

## Quickstart (Local Development)

### 1. Prerequisites
- **Node.js 20+** and **npm** (note: `.npmrc` sets `legacy-peer-deps=true` automatically)
- **Git**
- Access to a **Staging / Dev Supabase project** (never connect local dev to Production)
- At least one test/capped LLM API key (`OPENROUTER_API_KEY`, `GROQ_API_KEY`, or `GEMINI_API_KEY`)
- *(Optional)* Python 3.11+ if running `backend/`

### 2. Clone & Install

```bash
git clone <repo-url>
cd Healio.AI
npm install
```

### 3. Configure Environment Variables

```bash
cp .env.example .env.local
```

Fill in `.env.local` using **Staging/Dev** keys only (see [.env.example](.env.example) for details). Never commit `.env.local` or share production credentials.

### 4. Start the App

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

*(Optional)* If working on Python backend routes (`/api/py/*`):

```bash
cd backend
cp .env.example .env
pip install -r requirements.txt
python main.py
```

---

## Essential Commands

Run these checks before opening every Pull Request:

```bash
npm run lint        # ESLint (zero errors & warnings required)
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm run test        # Vitest unit & clinical safety suite
npm run check       # Runs lint + typecheck + test in sequence
npm run build       # Full Next.js production build verification
```

Other helpful scripts:
- `npm run test:watch` — Interactive Vitest watch mode
- `npx playwright test` — End-to-end Playwright browser tests (`e2e/`)

---

## Repository Structure

See [WORKSPACE_STRUCTURE.md](WORKSPACE_STRUCTURE.md) for the complete directory map. High-level highlights:

- `src/app/` — Pages & API routes (`/dashboard`, `/doctor`, `/admin`, `/api/*`)
- `src/app/dashboard/consult/` — **Active** AI consultation chat system *(note: `src/components/chat/` is legacy/deprecated and restricted by ESLint, except `DiagnosisResultCard`)*
- `src/lib/diagnosis/` & `src/lib/safety/` — **Protected** Bayesian MCMC, DDI, and safety guardrails (requires CODEOWNER approval)
- `supabase/migrations/` — SQL schema and RLS migrations
- `docs/` — Architecture, product specs, and [docs/HANDOVER_GUIDE.md](docs/HANDOVER_GUIDE.md)

---

## Team Collaboration & Safety

All contributors **must** read [CONTRIBUTING.md](CONTRIBUTING.md) before pushing code.

- `master` is branch-protected: direct pushes are disallowed.
- All work happens on short-lived feature branches merged via Pull Request.
- Every PR must pass GitHub Actions CI (`npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, and secret-hygiene checks) and review.
