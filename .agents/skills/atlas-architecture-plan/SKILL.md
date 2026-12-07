---
name: atlas-architecture-plan
description: Plan or refresh the architecture and incremental migration of Atlas Portfolio's Next.js frontend and FastAPI backend. Use for repository-wide module organization, dependency boundaries, or a phased architecture refactor.
---

# Plan the Atlas architecture

Treat the invocation as a planning request. Accept an optional focus or scope constraint from the user. Save the resulting plan in US English to `plans/atlas-architecture-plan.md` by default. Application changes require a separate implementation request. Preserve in-progress work in the checkout.

## Establish the baseline

Read the root and app-level `AGENTS.md`, the product README, and the architecture, technical specification, and engineering sections of `README-TECHNICAL.md`. Inspect the working tree, current entry points, OpenAPI contract, tests, migrations, CI, ADRs, and active plans. Read the installed Next.js guide for affected conventions. Treat proposals in the technical README as design inputs and verify what runs today. Use the existing architecture plan, when present, as a starting point and recheck its claims against the current checkout.

Use the repository skills in `.agents/skills/` for their specific decisions.

| Skill | Use |
| --- | --- |
| `ecc-plan`, `change-impact` | Establish scope, evidence, callers, invariants, and acceptance criteria. |
| `frontend-patterns`, `frontend-a11y` | Define routes, client/server boundaries, state ownership, localization, and accessible behavior. |
| `hexagonal-architecture`, `fastapi-patterns` | Define backend contexts, dependency direction, transaction ownership, adapters, and composition. |
| `contract-first` | Preserve the OpenAPI contract and check consumer and provider compatibility. |
| `blueprint` | Build the dependency graph, independently reviewable stages, and rollback points for a multi-PR plan. |

## Delegate analysis and review

Assign read-only work and ask each agent for file references, a proposed structure, risks, and verification criteria. Run the frontend and backend analyses in parallel for a repository-wide plan.

- `ecc-react-reviewer` owns frontend routes, module boundaries, remote and local state, effects, and session-scoped requests. The parent checks accessibility or delegates to `ecc-a11y-architect` when navigation, focus, or form semantics need deeper review.
- `ecc-fastapi-reviewer` owns backend routes, use cases, persistence, transaction ownership, authorization, and worker entry points. Add `ecc-database-reviewer` when a proposal touches migration metadata, schema, or locking semantics.
- The parent performs the planner role and writes the plan. Once the draft exists, delegate independent review to `ecc-architect`. Ask for circular dependencies, unnecessary layers, HTTP and worker compatibility gaps, unsafe sequencing, and missing evidence or checks. Address material findings before delivery. If delegation is unavailable, review the same questions locally and record that limitation.

## Deliver an actionable plan

Include current evidence, a target directory tree, ownership and allowed import directions, and a full vertical example from route to API and persistence. Map existing call paths into the proposed modules. Record trade-offs, open decisions, and how to enforce the boundaries with the existing toolchain. Justify structural changes by how they improve discoverability, isolate change, or make behavior testable.

Divide delivery into reviewable PR stages. Give each stage its prerequisites, touched paths, exit criteria, available commands, and rollback. Cover browser deep links and focus, locale preferences, resource authorization and CSRF, decimal behavior, import retries and idempotency, and durable worker messages. Identify compatibility entry points and eventual cleanup. Surface potential compatibility changes as decisions, with evidence and review criteria.

Summarize the recommended structure, first implementation stage, plan path, and any checks that could not be verified. For a future implementation request, use the plan to select a stage, apply `verification-loop`, and update the plan with the observed results.
