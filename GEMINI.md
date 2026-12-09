# Arovia.AI — Mandatory AI Assistant & Developer Rules

> **Applies automatically to every contributor and every AI coding tool used on this repository.**
> Full team & engineering rulebook: [`.agents/rules/arovia-team-and-safety-rules.md`](.agents/rules/arovia-team-and-safety-rules.md) | Contributor workflow: [`CONTRIBUTING.md`](CONTRIBUTING.md) | Maintainer handover: [`docs/HANDOVER_GUIDE.md`](docs/HANDOVER_GUIDE.md).

## 1. Brand & Identity
- Always use **Arovia.AI** (`Arovia`) in UI copy, docs, PDFs, and comments—never "Healio".

## 2. 10-Person Team Allocation & Scope Boundaries
Stay inside your assigned scope. Cross-scope edits require tagging the scope owner + `@JatinMakhija-10` on the PR:
- **UI/UX:** `Joyit` (Lead UI/UX, flows, Figma, accessibility) · `Hemanya` (UI/UX ↔ Frontend Bridge: Tailwind/Radix/Framer UI components)
- **Engineering:**
  - `Christo`: Frontend & Dashboard (`src/app/dashboard/`, `src/components/`, `src/hooks/`, `src/stores/`, Health Sync UI, PDF export UI)
  - `Apoorva`: AI Chat, Dialogue State & Safety (`src/app/api/chat/`, `src/lib/diagnosis/dialogue/`, `src/lib/safety/`, `src/lib/prompts/`, LLM routing)
  - `Prasoon`: Bayesian MCMC, Persona, DDI & Wearables (`src/lib/diagnosis/advanced/`, `src/lib/diagnosis/orchestrator.ts`, `src/lib/diagnosis/ddi/`, `src/lib/health/`, `src/app/api/diagnose/`)
  - `Shanil`: Backend, Supabase DB/Migrations/RLS, Auth & FastAPI (`supabase/`, `src/middleware.ts`, `src/lib/rbac.ts`, `src/lib/supabase*.ts`, `backend/`, `src/app/api/account|billing|credits|admin/`)
  - `Saksham`: RAG Knowledge, Ingestion & QA/CI (`src/lib/rag/`, `src/lib/ai/jina.ts`, `scripts/`, `src/lib/diagnosis/testing/`, `e2e/`, `.github/`)
- **Research:**
  - `Sanidh`: Research ↔ Tech/QA Bridge (18-persona sims, 0–4 `QualityScoringEngine` audits, `eval:rag`, schema/prompt feedback loop with Apoorva & Saksham)
  - `Shruti`: Clinical Safety & Triage Research (P1/P2/P3 symptom schemas, red-flag triggers, disclaimers, DDI edge cases)
  - `Sukhada`: Ayurveda, Homeopathy & Wellness Research (Boericke, Prakriti/Vikriti/Agni, home remedies, Learn cards)

## 3. Non-Negotiable Security, Git & Environment Rules
1. **Never push directly to `master` or `main`.** Always create a branch (`feat/<name>-<topic>`, `fix/<name>-<topic>`, `docs/<name>-<topic>`, `test/<name>-<topic>`) and open a Pull Request.
2. **Never commit secrets or PII/PHI.** Never commit `.env`, `.env.local`, `backend/.env`, `.test-credentials.md`, `.pem`/`.key`, `.helm-diag/`, hardcoded passwords/tokens, or real patient data.
3. **Staging/Dev Only:** Local dev and AI-generated tests MUST target `http://localhost:3000` and the **Staging/Dev** Supabase project with capped dev API keys—never Production DB or uncapped billing keys.
4. **Server-Side Auth & RBAC:** Every privileged API route MUST verify `supabase.auth.getUser()` and check `profiles.role` from the DB server-side (never rely solely on `middleware.ts` or client checks). Never expose secret env vars with `NEXT_PUBLIC_`. Validate payloads with `zod`.

## 4. Clinical Safety, Phase 1 Lock & Codebase Rules
1. **Never Bypass the Clinical Pipeline:** Preserve emergency red-flag detection (`redFlagDetector.ts`), intake state (`ConversationIntakeState.ts`), question selector (`NextQuestionSelector.ts`), Bayesian MCMC convergence gates (`MCMCEngine.ts`), DDI/allergy filters (`ddi/`, `safetyFilter.ts`), and `outputValidator.ts`. The LLM formats verified outputs—never let the LLM invent diagnoses or override emergency escalation.
2. **Phase 1 Lock (`src/lib/phaseConfig.ts` & `src/middleware.ts`):** Do NOT enable Phase 2 feature flags or remove Phase 2 route redirects without explicit maintainer approval.
3. **Active vs. Deprecated Chat:** Use `src/app/dashboard/consult/` and `src/lib/chat/`. Do NOT import deprecated files from `src/components/chat/` (only `DiagnosisResultCard`, `MedicalReportPDF`, `MentalHealthAssessmentCard`, and `SourcesDisclosure` are allowed by `eslint.config.mjs`).
4. **Database Migrations (`supabase/migrations/`):** Never edit already-committed migrations. Always create a new timestamped `.sql` file with `ENABLE ROW LEVEL SECURITY` and explicit RLS policies. Never run `DROP TABLE`, `TRUNCATE`, or unfiltered `DELETE`.
5. **Workspace Hygiene:** Never leave temp logs, scripts, PDFs, or Office lock files (`~$*.docx`) in the repo root (follow `WORKSPACE_STRUCTURE.md`).

## 5. Mandatory Verification Before Every Commit / PR
Before finishing any code change or opening a PR, run and verify:
- `npm run check` (`eslint` with 0 errors/warnings + `tsc --noEmit` + `vitest run`)
- `npm run build`
Never claim checks passed without running them after your final edit.

---

<!-- code-review-graph MCP tools -->
## MCP Tools: code-review-graph

**IMPORTANT: This project has a knowledge graph. ALWAYS use the
code-review-graph MCP tools BEFORE using Grep/Glob/Read to explore
the codebase.** The graph is faster, cheaper (fewer tokens), and gives
you structural context (callers, dependents, test coverage) that file
scanning cannot.

### When to use graph tools FIRST

- **Exploring code**: `semantic_search_nodes` or `query_graph` instead of Grep
- **Understanding impact**: `get_impact_radius` instead of manually tracing imports
- **Code review**: `detect_changes` + `get_review_context` instead of reading entire files
- **Finding relationships**: `query_graph` with callers_of/callees_of/imports_of/tests_for
- **Architecture questions**: `get_architecture_overview` + `list_communities`

Fall back to Grep/Glob/Read **only** when the graph doesn't cover what you need.

### Key Tools

| Tool | Use when |
|------|----------|
| `detect_changes` | Reviewing code changes — gives risk-scored analysis |
| `get_review_context` | Need source snippets for review — token-efficient |
| `get_impact_radius` | Understanding blast radius of a change |
| `get_affected_flows` | Finding which execution paths are impacted |
| `query_graph` | Tracing callers, callees, imports, tests, dependencies |
| `semantic_search_nodes` | Finding functions/classes by name or keyword |
| `get_architecture_overview` | Understanding high-level codebase structure |
| `refactor_tool` | Planning renames, finding dead code |

### Workflow

1. The graph auto-updates on file changes (via hooks).
2. Use `detect_changes` for code review.
3. Use `get_affected_flows` to understand impact.
4. Use `query_graph` pattern="tests_for" to check coverage.
