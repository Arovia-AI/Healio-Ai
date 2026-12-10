# Healio AI — Team Handover & Delivery Charter

## Purpose
This is the operating agreement for the Arovia AI team contributing to Healio. It separates product delivery from clinical, security, data, and production decisions so work can move quickly without putting users or the platform at risk.

## Access and decision boundaries

| Area | Team access | Founder approval required |
| --- | --- | --- |
| Feature branches, UI, tests, documentation | Create and update through pull requests | No, within an approved task |
| `master` | Do not push directly | Yes — merge only after review |
| Clinical logic, triage, emergency wording, Ayurveda recommendations | Propose changes with research evidence | Yes |
| Authentication, authorization, RLS, migrations, patient data | Do not change without an assigned task | Yes |
| Production secrets, API keys, production Supabase, production deployment | No access or use | Founder-only |
| Dependencies and infrastructure | Propose in a pull request with rationale | Yes for material changes |

**Non-negotiable:** Never commit credentials, patient data, `.env` files, production exports, or private clinical material. Work locally or against approved development/staging services only.

## Team roles

| Member | Role | Primary responsibility | Expected outputs |
| --- | --- | --- | --- |
| Joyit Aryan Narang | Product Design Lead | Own user journeys, interface consistency, accessibility, and handoff specifications. | Flows, wireframes, component specs, UX acceptance criteria. |
| Hemanya G | UI/UX & Frontend Engineer | Turn approved designs into responsive, accessible frontend components. | Frontend PRs, UI states, visual regression notes. |
| Apoorva Kumar | Frontend Integration Engineer | Connect approved UI to typed APIs and existing application flows without changing clinical behavior. | Integration PRs, loading/error states, test evidence. |
| Christo Syril | Backend/API Engineer | Build and maintain scoped server APIs, validations, and integrations. | API PRs, contracts, unit tests, documentation. |
| Prasoon Ranjan Shrivastava | Full-Stack Engineer | Deliver assigned end-to-end features and assist with technical integration. | Feature branches, tests, implementation notes. |
| Shanil Singh | Platform & QA Engineer | Improve reliability, test coverage, debugging, and release readiness. | Test plans, bug fixes, QA reports, CI improvements. |
| Saksham Mittal | Product Operations & QA Coordinator | Turn requirements into tickets, coordinate testing, and maintain release checklists. | Groomed issues, acceptance criteria, weekly delivery status. |
| Sanidh Atreya | Clinical Safety & Knowledge Researcher | Review clinical content, safety constraints, sources, and evaluation cases. Does not independently deploy clinical rule changes. | Evidence briefs, safety test cases, review notes. |
| Shruti Venkatchari | Research & Knowledge Base Associate | Curate cited research inputs and maintain source traceability for approved content. | Research briefs, source register updates, evidence summaries. |
| Sukhada Sarang Hore | Project Coordinator & User-Feedback QA | Coordinate delivery, pilot feedback, and documentation across product and operations. | Sprint notes, feedback reports, release documentation. |

## Working workflow

1. Saksham creates or confirms a GitHub issue with scope, owner, acceptance criteria, and risk level.
2. The assigned owner creates a branch: `feat/<area>-<short-name>`, `fix/<area>-<short-name>`, or `docs/<short-name>`.
3. Make the smallest safe change. Keep clinical, database, authorization, and deployment work isolated from ordinary feature work.
4. Open a pull request that links the issue and includes tests, screenshots for UI work, and rollback notes where relevant.
5. At least one peer reviews ordinary changes. A founder reviews any protected area listed above.
6. Merge only after review and required checks pass. No direct push to `master`.

## Pull-request minimum checklist

- [ ] Linked GitHub issue and named owner
- [ ] Scope is limited to the approved task
- [ ] No credentials, patient data, or production configuration included
- [ ] Tests/lint/build evidence included, where applicable
- [ ] UI changes include screenshots or a short recording
- [ ] Clinical, security, database, or deployment impact explicitly marked
- [ ] Documentation updated where behavior changed

## Escalate immediately

Stop work and tag a founder if you find a patient-safety issue, exposed credential, access-control weakness, production-data concern, emergency-content issue, unexpected data migration, or a change that could alter medical guidance.

## Operating cadence

- Daily: update the assigned GitHub issue with progress or blockers.
- Weekly: Sukhada and Saksham publish delivery status, risks, and next-week ownership.
- Before release: Shanil coordinates QA; Sanidh confirms clinical-safety evidence for any affected guidance; founders approve the release.

## Current repository control

The repository is private. The **Arovia Chatbot** GitHub team has write access for delivery work; founders retain administrative control. Until GitHub branch protection is enabled for this private repository, this charter's no-direct-push rule is mandatory.