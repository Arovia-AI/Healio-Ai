# Contributing to Arovia.AI

Welcome to the engineering team! With 10+ developers shipping in parallel, following these rules keeps the application stable, patient-safe, and free of merge conflicts.

---

## 1. Golden Rules (Non-Negotiable)

1. **Never push directly to `master`.** Always create a branch and open a Pull Request.
2. **Never commit secrets or PII.** Never commit `.env*` (except `.env.example`), `.test-credentials.md`, API keys, DB passwords, or real user/patient data.
3. **Never test against Production.** Always run against `http://localhost:3000` and the **Staging/Dev** Supabase project.
4. **Stay inside your assigned scope.** High-risk clinical, safety, auth, database, and billing files are protected by [CODEOWNERS](.github/CODEOWNERS) and require maintainer approval.
5. **Never merge broken builds.** Every PR must pass `npm run check` (`lint` + `typecheck` + `test`) and `npm run build`.

---

## 2. Git & Pull Request Workflow

### Branch Naming
Use clear, scoped branch names with your name/initials and task:
- `feat/<name>-<short-topic>` (e.g., `feat/riya-analytics-date-filter`)
- `fix/<name>-<short-topic>` (e.g., `fix/arjun-mobile-sidebar`)
- `docs/<name>-<short-topic>`
- `test/<name>-<short-topic>`

### Step-by-Step Workflow
```bash
# 1. Start from the latest master
git checkout master
git pull origin master

# 2. Create your feature branch
git checkout -b feat/yourname-short-description

# 3. Make focused changes (aim for < 400 lines per PR)
# ...

# 4. Run full local verification before committing
npm run check
npm run build

# 5. Commit with a clear message and push
git add <specific-files>   # Avoid blind `git add .` if you created temp files
git commit -m "feat(dashboard): add date range filter to analytics"
git push -u origin feat/yourname-short-description
```

Open a Pull Request against `master`, fill out [the PR template](.github/pull_request_template.md), attach screenshots/screen recordings for UI changes, and request review.

---

## 3. Codebase Boundaries, 10-Person Ownership & What Not to Break

Full AI & team rules live in [`.agents/rules/arovia-team-and-safety-rules.md`](.agents/rules/arovia-team-and-safety-rules.md) (mirrored in `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`, `.windsurfrules`, and `.github/copilot-instructions.md` so every AI coding assistant enforces them automatically).

### Team Scope Ownership
Stay inside your assigned scope; cross-scope edits require tagging the scope owner + `@JatinMakhija-10`:
- **UI/UX:** `Joyit` (Lead UI/UX, Figma, flows) · `Hemanya` (UI/UX ↔ Frontend Bridge: Tailwind/Radix/Framer UI components)
- **Engineering:**
  - `Christo` — Frontend & Dashboard (`src/app/dashboard/`, `src/components/`, `src/hooks/`, `src/stores/`)
  - `Apoorva` — AI Chat, Dialogue State & Safety (`src/app/api/chat/`, `src/lib/diagnosis/dialogue/`, `src/lib/safety/`, `src/lib/prompts/`)
  - `Prasoon` — Bayesian MCMC, Persona, DDI & Wearables (`src/lib/diagnosis/advanced/`, `src/lib/diagnosis/orchestrator.ts`, `src/lib/diagnosis/ddi/`, `src/lib/health/`, `src/app/api/diagnose/`)
  - `Shanil` — Backend, Supabase DB/Migrations/RLS, Auth & FastAPI (`supabase/`, `src/middleware.ts`, `src/lib/rbac.ts`, `src/lib/supabase*.ts`, `backend/`, `src/app/api/account|billing|credits|admin/`)
  - `Saksham` — RAG Knowledge, Ingestion & QA/CI (`src/lib/rag/`, `src/lib/ai/jina.ts`, `scripts/`, `src/lib/diagnosis/testing/`, `e2e/`, `.github/`)
- **Research:**
  - `Sanidh` — Research ↔ Tech/QA Bridge (18-persona sims, 0–4 scoring, `eval:rag`, schema/prompt feedback)
  - `Shruti` — Clinical Safety & Triage Research (P1/P2/P3 schemas, red flags, disclaimers, DDI edge cases)
  - `Sukhada` — Ayurveda, Homeopathy & Wellness Content Research (Boericke, Prakriti/Vikriti/Agni, home remedies, Learn cards)

### Active vs. Deprecated Chat Code
- **Active chat UI & hooks:** `src/app/dashboard/consult/` and `src/lib/chat/`.
- **Deprecated legacy chat:** `src/components/chat/` (except `DiagnosisResultCard`, `MedicalReportPDF`, `MentalHealthAssessmentCard`, and `SourcesDisclosure`). ESLint enforces `no-restricted-imports` to prevent importing deprecated modules. Do not re-introduce imports from `src/components/chat/`.

### Phase 1 Feature-Flag Lock
- Do **not** flip Phase 2 flags to `true` in `src/lib/phaseConfig.ts` or remove Phase 2 route guards in `src/middleware.ts` without maintainer approval.

### Protected Areas (Require `@JatinMakhija-10` Approval)
Do **not** modify these unless a task explicitly asks for it and the maintainer reviews your PR:
- **Clinical & Safety Engines:** `src/lib/diagnosis/`, `src/lib/safety/`, `src/lib/prompts/`, `src/lib/rag/`, `src/lib/ai/`
- **Core API Endpoints:** `src/app/api/chat/`, `src/app/api/diagnose/`, `src/app/api/admin/`, `src/app/api/account/`, `src/app/api/billing/`, `src/app/api/credits/`
- **Auth, RBAC & Clients:** `src/middleware.ts`, `src/context/AuthContext.tsx`, `src/lib/supabase.ts`, `src/lib/supabaseServer.ts`, `src/lib/rbac.ts`
- **Database Migrations:** `supabase/`
- **Build & CI Configs:** `.github/`, `package.json`, `next.config.ts`, `eslint.config.mjs`, `tsconfig.json`

### Database Migration Rules
- **Never edit an already-committed migration file** under `supabase/migrations/`.
- If a feature requires a table/column/policy change, create a **new** timestamped migration file (`YYYYMMDD_short_description.sql`), add `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` with explicit RLS policies, and test it on **Staging** first.
- Never run `DROP TABLE`, `TRUNCATE`, or un-filtered `DELETE` against shared databases.

---

## 4. Code & Security Standards

- **API Route Security:** Never rely solely on client-side checks or `src/middleware.ts` for privileged endpoints. Every server API route must call `supabase.auth.getUser()` and verify roles against `profiles` (see `src/app/api/admin/stats/route.ts` as a reference).
- **Client vs. Server Env Vars:** Never rename secret keys to start with `NEXT_PUBLIC_`. Anything with `NEXT_PUBLIC_` is bundled into public browser JavaScript.
- **Input Validation:** Validate API request payloads with `zod` (`src/lib/validation/`).
- **Unused Variables:** ESLint warns on unused vars unless prefixed with `_` (e.g., `_unusedParam`). Keep `npm run lint` at **0 errors and 0 warnings**.
- **Workspace Hygiene:** Do not leave temporary test files, logs, or generated PDFs in the repository root. See [WORKSPACE_STRUCTURE.md](WORKSPACE_STRUCTURE.md).
