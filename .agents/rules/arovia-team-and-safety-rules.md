# Arovia.AI — Mandatory Engineering, Clinical Safety, Team & AI Rules

> **Scope:** Applies to **all human contributors** and **all AI coding assistants** (Antigravity, Cursor, Windsurf, Claude Code, Gemini, Codex, GitHub Copilot) working anywhere in this repository.

---

## 1. Brand & Product Identity

- The product name is **Arovia.AI** (`Arovia`). Always use **Arovia.AI** in UI copy, PDFs, Word docs, comments, and documentation—never "Healio".
- Tagline: *"Where Science Meets Soul."*

---

## 2. 10-Person Team Allocation & Folder Ownership

To prevent merge conflicts and accidental regressions across parallel workstreams, **stay inside your assigned domain**. If a task requires editing another owner's directory, coordinate first and tag that owner + `@JatinMakhija-10` on the PR.

### UI / UX Track
- **Joyit — Lead UI/UX Designer:** User journeys, Figma wireframes, mobile responsiveness, accessibility, PDF report visual design, and Phase 2 portal designs.
- **Hemanya — UI/UX ↔ Frontend Bridge:** Translates Joyit's designs into React/Tailwind/Radix UI/Framer Motion components (`src/components/ui/`, chat widgets, layout polish) alongside Christo.

### Engineering Track
- **Christo — Frontend & Patient Dashboard Lead:** `src/app/dashboard/`, `src/components/`, `src/hooks/`, `src/stores/`, interactive chat widgets, Health Sync UI, PDF export UI, and Phase 1/2 UI gating.
- **Apoorva — AI Chat, Dialogue State & Safety Lead:** `src/app/api/chat/`, `src/lib/diagnosis/dialogue/` (`ConversationIntakeState`, `SymptomQuestionSchemas`, `NextQuestionSelector`), `src/lib/safety/`, `src/lib/prompts/`, and OpenRouter/Groq/Gemini routing.
- **Prasoon — Diagnosis Math, Persona & Wearables Lead:** `src/lib/diagnosis/advanced/` (`MCMCEngine`, `PersonaEngine`, `ClinicalDecisionRules`), `src/lib/diagnosis/orchestrator.ts`, `src/lib/diagnosis/ddi/`, `src/app/api/diagnose/`, and `src/lib/health/` (`healthSyncEngine.ts`).
- **Shanil — Backend, Database, Auth & Infra Lead:** `supabase/`, `src/middleware.ts`, `src/lib/rbac.ts`, `src/lib/supabase*.ts`, `backend/` (Python FastAPI + Resend), `src/app/api/account/`, `src/app/api/billing/`, `src/app/api/credits/`, and `src/app/api/admin/`.
- **Saksham — RAG Knowledge, Ingestion & QA/CI Lead:** `src/lib/rag/`, `src/lib/ai/jina.ts`, `scripts/`, `src/lib/diagnosis/testing/`, `e2e/`, `vitest.config.ts`, and `.github/`.

### Research & Clinical Content Track
- **Sanidh — Research ↔ Tech / QA Bridge:** Runs multi-turn persona evaluations (`persona_terminal.py`, `persona_chat_sim.py`), 0–4 `QualityScoringEngine` audits, and `npm run eval:rag`; converts clinical findings into concrete schema/prompt updates with Apoorva and Saksham.
- **Shruti — Clinical Safety & Triage Research:** Audits symptom question schemas (P1/P2/P3 priorities), red-flag escalation triggers, medical disclaimers, and DDI/clinical rule edge cases.
- **Sukhada — Ayurveda, Homeopathy & Wellness Content Research:** Audits Boericke homeopathy chunks, classical Ayurvedic logic (Prakriti/Vikriti/Agni), Indian home remedies (*nuskhe*), and educational Learn cards.

---

## 3. Non-Negotiable Security & Access Rules

1. **Never push directly to `master` (or `main`).** All work MUST go through a feature branch and Pull Request (`feat/<name>-<topic>`, `fix/<name>-<topic>`, `docs/<name>-<topic>`, `test/<name>-<topic>`).
2. **Never commit secrets or PII/PHI.** Never commit `.env`, `.env.local`, `backend/.env`, `.test-credentials.md`, `.pem`/`.key` files, `.helm-diag/` user logs, API keys, DB passwords, or real patient records.
3. **Never hardcode secrets or tokens in code/scripts.** Always read from `process.env.*` / `os.getenv(...)`.
4. **Staging/Dev Only for Interns & AI Agents:** Local development and AI-assisted edits must ONLY target `http://localhost:3000` and the **Staging/Dev** Supabase project with capped dev API keys—never Production DBs or uncapped billing keys.
5. **Server-Side Auth & RBAC:** Never rely solely on `src/middleware.ts` or client checks for privileged endpoints. Every admin/doctor API route MUST verify `supabase.auth.getUser()` and check `profiles.role` from the database server-side.
6. **Client vs. Server Env Vars:** Never prefix secret keys with `NEXT_PUBLIC_`. Validate all API request bodies with `zod` (`src/lib/validation/`).

---

## 4. Clinical Safety & Architecture Guardrails (CRITICAL)

1. **Never Bypass the Safety & Math Pipeline:**
   - Every consultation turn MUST preserve the emergency red-flag check (`redFlagDetector.ts`), intake state memory (`ConversationIntakeState.ts`), next-question selector (`NextQuestionSelector.ts`), Bayesian MCMC convergence gates (`MCMCEngine.ts`), DDI/allergy filters (`ddi/`, `safetyFilter.ts`), and `outputValidator.ts`.
   - The LLM is a **plain-language formatter only**—never prompt or allow the LLM to invent diagnoses, skip P1 intake questions, or soften emergency escalation messages.
2. **Phase 1 Lock (`src/lib/phaseConfig.ts` & `src/middleware.ts`):**
   - Do NOT enable Phase 2 flags (`showDoctorPortal`, `showVideoConsult`, `showAdminPanel`, `showWellnessSection`, etc.) or remove Phase 2 route redirects without explicit maintainer approval.
3. **Active vs. Deprecated Chat Code:**
   - **Active chat system:** `src/app/dashboard/consult/` and `src/lib/chat/`.
   - **Deprecated legacy chat:** `src/components/chat/` (only `DiagnosisResultCard`, `MedicalReportPDF`, `MentalHealthAssessmentCard`, and `SourcesDisclosure` are whitelisted in `eslint.config.mjs`). Never import other deprecated modules from `src/components/chat/`.
4. **Database Migrations (`supabase/migrations/`):**
   - **Never edit an already-committed migration file.**
   - Always create a **new** timestamped migration (`YYYYMMDD_description.sql`) with `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` and explicit RLS policies.
   - Never run `DROP TABLE`, `TRUNCATE`, or unfiltered `DELETE`.
5. **Workspace Hygiene:**
   - Keep the repo root clean (`WORKSPACE_STRUCTURE.md`). Place docs/PDFs in `docs/` (`docs/pdf_reports/`), scripts in `scripts/`, and never commit MS Office lock files (`~$*.docx`).

---

## 5. Mandatory Verification Before Every Commit / PR

Every developer and AI assistant MUST run and pass these checks locally before declaring work done or opening a PR:

```bash
npm run check   # Runs ESLint (0 errors/warnings) + tsc --noEmit + vitest run
npm run build   # Verifies Next.js production build
```

- If modifying dialogue, intake, safety, or diagnosis code, explicitly verify `src/lib/diagnosis/dialogue/__tests__/` and `src/tests/p0_security_and_safety.test.ts` pass.
- Never claim tests or builds pass without actually running them after your final edit.
- Keep PRs focused (< 400 lines where possible), use `.github/pull_request_template.md`, and attach screenshots for UI changes.
