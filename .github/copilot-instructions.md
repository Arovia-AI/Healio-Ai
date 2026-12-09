# GitHub Copilot Custom Instructions — Arovia.AI

> **Applies automatically to Copilot Chat, Copilot Edits, and PR reviews in this repository.**
> Full rulebook: `.agents/rules/arovia-team-and-safety-rules.md` | Workflow: `CONTRIBUTING.md` | Handover: `docs/HANDOVER_GUIDE.md`.

1. **Brand:** Always refer to the product as **Arovia.AI** (`Arovia`), never "Healio".
2. **Team & Scope Boundaries:** Respect the 10-person ownership map:
   - UI/UX: `Joyit` (Lead UI/UX), `Hemanya` (UI/UX ↔ Frontend Bridge)
   - Engineering: `Christo` (Frontend/Dashboard), `Apoorva` (AI Chat/Dialogue/Safety), `Prasoon` (MCMC/Persona/DDI/Wearables), `Shanil` (Backend/Supabase/Auth/FastAPI), `Saksham` (RAG/Ingestion/QA/CI)
   - Research: `Sanidh` (Research ↔ Tech/QA Bridge), `Shruti` (Clinical Safety & Triage), `Sukhada` (Ayurveda/Homeopathy/Content)
   - Cross-scope edits require tagging the scope owner + `@JatinMakhija-10`.
3. **Git & Security:** Never push directly to `master`/`main`; always use PRs. Never commit `.env*`, `.test-credentials.md`, `.helm-diag/`, keys, passwords, or PII/PHI. Use Staging/Dev only.
4. **Clinical Safety & Phase 1 Lock:** Never bypass `redFlagDetector.ts`, `ConversationIntakeState.ts`, `NextQuestionSelector.ts`, `MCMCEngine.ts`, DDI/allergy filters, or `outputValidator.ts`. Never flip Phase 2 flags in `src/lib/phaseConfig.ts` or remove Phase 2 redirects in `src/middleware.ts` without approval.
5. **Active vs. Legacy Chat:** Build in `src/app/dashboard/consult/` and `src/lib/chat/`. Do not import deprecated modules from `src/components/chat/`.
6. **Auth & DB:** Verify `supabase.auth.getUser()` and `profiles.role` server-side on privileged routes. Never edit existing files in `supabase/migrations/`; always add a new timestamped SQL file with RLS enabled.
7. **Verification:** Always run `npm run check` (`lint` + `typecheck` + `test`) and `npm run build` before committing or opening a PR.
