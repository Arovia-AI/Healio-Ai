## Summary
<!-- Briefly describe what this PR does and link the GitHub Issue (e.g., Closes #12). -->

## Type of Change
- [ ] UI / Frontend improvement
- [ ] New feature (non-breaking)
- [ ] Bug fix
- [ ] Documentation / Tests
- [ ] Database migration *(requires lead approval — new timestamped SQL file only)*
- [ ] Protected clinical / auth / billing code *(requires CODEOWNER review)*

## How Was This Tested?
<!-- Describe manual test steps and include screenshots/recordings for UI changes. -->

## Pre-Merge Checklist
- [ ] Branch is up to date with `master` and scoped to a single task (< 400 lines changed where possible)
- [ ] Changes stay inside my assigned team scope (or the scope owner + `@JatinMakhija-10` are tagged for review)
- [ ] If AI-assisted: verified code follows `.agents/rules/arovia-team-and-safety-rules.md` (Arovia.AI branding, Phase 1 lock, clinical pipeline intact)
- [ ] `npm run check` (`lint` + `typecheck` + `vitest run`) passed locally
- [ ] `npm run build` succeeded locally
- [ ] No `.env*`, API keys, passwords, or real patient/user data included in this PR
- [ ] If DB schema changed: added a **new** migration in `supabase/migrations/` (never edited existing applied migrations)
