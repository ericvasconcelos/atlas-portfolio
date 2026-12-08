# Atlas Portfolio architecture and migration plan

## Recommendation

Organize the Next.js app by user-facing feature and the Python backend by business context. Keep the product monorepo, one FastAPI application, and the existing Celery worker using the same Python package. Use FastAPI routers as HTTP adapters and extract pure rules and use cases where transaction boundaries or external dependencies justify them. Start with the portfolio overview and its dashboard read endpoint. That slice exercises routing, session handling, typed requests, and data-quality presentation without changing a write path.

This proposal uses the dashboard redesign checkout at `1edfc24` and includes existing uncommitted redesign work. Align implementation with the integrated redesign before editing shared web files. Treat URLs, HTTP behavior, financial rules, schema, task delivery, and the current visual design as compatibility requirements. Cache libraries, new services, packaging changes, and a new component library require their own justification and can be decided independently of this refactor.

At the initial baseline review on December 7, 2026, the redesign was reported on the current branch with uncommitted changes, and the report-retention proposal was pending. ADR-0005 now records that new report jobs remain unenrolled by default while existing expiry snapshots continue to apply. The host did not expose Bun on `PATH`, so no application test baseline was run during that planning update. The frontend and backend analyses and an independent architecture review are recorded in the constraints below.

## Current evidence

| Area | Observation and impact |
| --- | --- |
| Web routes | [`app/page.tsx`](../apps/web/app/page.tsx) and [`app/portfolios/[[...path]]/page.tsx`](<../apps/web/app/portfolios/[[...path]]/page.tsx>) render the same entry point. [`portfolio-app.tsx`](../apps/web/app/portfolio-app.tsx) parses sections and IDs, owns session and portfolio state, performs requests and polling, and renders every screen. Its effects and navigation behavior must be mapped before extracting them. |
| Workspace | [`atlas-page.tsx`](../apps/web/app/atlas-page.tsx), [`atlas-shell.tsx`](../apps/web/app/atlas-shell.tsx), and [`app/i18n`](../apps/web/app/i18n) already separate request preferences, preferences state, and shell rendering. Extend those boundaries, including the provider lifetime, as routes move into layouts. |
| HTTP | [`app/main.py`](../apps/api/app/main.py) registers routes and contains session handling, data queries, response serialization, transaction logic, and error mapping. [`ledger.py`](../apps/api/app/ledger.py) combines decimal rules, authorization, and database writes. [`valuation.py`](../apps/api/app/valuation.py) and [`simulations.py`](../apps/api/app/simulations.py) already contain testable calculations alongside I/O. |
| Workers and migrations | [`tasks.py`](../apps/api/app/tasks.py), [`outbox.py`](../apps/api/app/outbox.py), and [`celery_app.py`](../apps/api/app/celery_app.py) use stable Celery task names and entry points. Both [`alembic/env.py`](../apps/api/alembic/env.py) and [revision `0002`](../apps/api/alembic/versions/0002_delivery_schema.py) import `app.models.Base`. Revision `0002` calls `Base.metadata.create_all`, making the metadata and import path part of the fresh-database compatibility surface. |
| Contract and checks | [`packages/contracts/openapi.yaml`](../packages/contracts/openapi.yaml) defines the checked-in HTTP contract. [`contracts:check`](../apps/web/scripts/check-contracts.mjs) checks TypeScript generation from the YAML. Runtime route and response parity needs API integration tests. [`validate.yml`](../.github/workflows/validate.yml) runs the browser suite against the Compose demo; the API suite uses [`compose.test.yaml`](../compose.test.yaml). |

## Frontend target

```text
apps/web/
  app/
    layout.tsx
    (workspace)/
      layout.tsx
      page.tsx
      portfolios/
        page.tsx
        [portfolioId]/
          layout.tsx
          page.tsx
          activity/page.tsx
          returns/page.tsx
          simulation/page.tsx
          simulation/[jobId]/page.tsx
          reports/page.tsx
          reports/[reportId]/page.tsx
          imports/page.tsx
          imports/[batchId]/page.tsx
          reconciliation/page.tsx
    api/                           # Existing same-origin proxy and logout
  features/
    portfolios/                    # List, creation, overview
    activity/
    returns/
    simulations/
    reports/
    imports/
    reconciliation/
  workspace/                       # Shell, navigation, session, preferences
  shared/
    api/                           # HTTP transport and error mapping
    i18n/                          # Request resolution and locale catalogs
    ui/                            # Reused primitives and design tokens
  tests/e2e/
```

- `app/` owns URL parameters, composition, and route-level loading and error states where applicable. The workspace layout owns the shell, navigation, and preferences provider. During migration, keep session, portfolio selection, and mutation invalidation in a provider at the workspace layout shared by explicit routes and the legacy catch-all. The portfolio layout composes portfolio-specific UI. Once the catch-all is retired, reassess the narrowest safe provider lifetime. Let the optional catch-all continue to serve `/portfolios` until the index moves. Switch to a required catch-all when adding the index if legacy tails still need it. Inventory the fallback for unknown paths and inaccessible portfolios before retiring the catch-all.
- Pages compose feature entry points. Each feature owns its screen, feature-specific components, API operations, form state, and polling. Features may import shared code. Cross-feature coordination goes through route composition, explicit inputs, or a documented public interface. Shared modules have no feature or route imports. Apply the same rule to CSS: tokens and resets are shared; workflow-specific styles live with their owners.
- Keep URL and browser history as the source of truth for selection, section, and detail IDs. Keep form drafts and pending state near the form. Preserve existing session-storage job recovery semantics. Keep the authenticated transport behind the Next.js proxy with current cookie, CSRF, idempotency, download, and `no-store` semantics. Scope responses and polling to the current session, portfolio, and job, ignoring responses after navigation or sign-out.
- Use server components for route composition and request preferences. Use client components for interactive forms, existing browser-side requests, and polling. Move private reads server-side only when the request/session path and private cache behavior are explicitly verified. Start with the current Bun, Next.js, and React stack. Consider a query library in a separate decision if several migrated features still duplicate cancellation and invalidation logic.
- Preserve `en-US`, `pt-BR`, and `es`, the persisted language/theme/value-visibility preferences, browser fallback, and request isolation. Preserve skip-link and heading focus, live statuses, and hash links to transaction and adjustment entries. [Next.js project structure](https://nextjs.org/docs/app/getting-started/project-structure) · [Server and Client Components](https://nextjs.org/docs/app/getting-started/server-and-client-components)
- Verify the workspace header publisher and mobile menu focus when navigating between a migrated route and the catch-all. Preserve report expiry checks and cancellation or isolation of import and job polling as routes change.

## Backend target

```text
apps/api/
  app/
    main.py                        # FastAPI composition, app.main:app
    http/                          # Shared session/CSRF dependencies and protocol errors
    modules/
      identity/
      portfolios/                  # Portfolio grants, ledger, positions, reconciliation
      market/                      # Instruments and versioned observations
      analytics/                   # Valuation snapshots and synthetic returns
      imports/                     # CSV preview, confirmation, resume
      simulations/                 # Frozen simulation inputs and trade calculation
      reports/                     # Manifests, artifacts, expiry and cleanup
    infrastructure/                # Shared DB/session, object storage and job delivery wiring
    models.py                      # SQLAlchemy metadata compatibility entry point
    tasks.py                       # Stable Celery task registration
    celery_app.py                  # Stable CLI and scheduler entry point
    outbox.py                      # Stable publisher entry point
  alembic/
  tests/{unit,integration}/
packages/contracts/
  openapi.yaml
  src/generated.ts
```

- Within a context, introduce `router.py` and HTTP schemas, `use_cases.py`, `domain.py`, or `persistence.py` as their responsibilities emerge. Grow those files into packages when there are multiple cohesive responsibilities. Routers adapt HTTP to typed inputs and outputs. Use cases own workflow ordering and the unit of work. Pure domain code owns calculations and invariants and uses Python `Decimal` without importing FastAPI, SQLAlchemy, Celery, or object-store SDKs.
- Define outbound ports in the application code when they isolate real I/O or provide a needed test seam. Adapters depend on those ports and the domain. Keep SQLAlchemy models at the persistence boundary and use one metadata registry. Prefer a direct, organization-scoped read query adapter for a dashboard projection. Use explicit transaction ownership for mutations and test atomic ledger, audit, idempotency, and outbox effects. Store publication intent in the same transaction as the state change and let the existing outbox process handle broker delivery.
- Contexts access one another through small application interfaces or explicit inputs. Portfolio code owns ledger mutations, and imports and reconciliation reuse that boundary. Market provides observations to analytics. Simulations and reports consume frozen, versioned inputs, and reports read completed simulations through a bounded read interface. Move shared claim, finish, and retry behavior out of `simulations.py` before separating report and simulation handlers. The worker composition wires handlers to the shared attempt lifecycle. Resolve a cross-context cycle by moving orchestration to its caller and passing data across the boundary.
- Keep Uvicorn, Compose, worker, beat, seed, and cleanup CLI entry points and deployed message signatures compatible. Keep `app.models.Base` available to existing migrations. Verify an empty-database migration and an upgrade from a copy at the existing revision before any move affecting metadata; preserve prior revision files and the schema head. [FastAPI router composition](https://fastapi.tiangolo.com/tutorial/bigger-applications/) · [Atlas technical boundaries](../README-TECHNICAL.md#1-boundaries-and-structure)
- Preserve import processing's per-row transaction, economic ordering, and idempotency key, and its existing worker checks for an active user and membership. Whether to revalidate portfolio grants during processing is a separate functional and authorization decision. The current outbox publisher sends to the broker while holding a database lock. A crash before commit can produce duplicate delivery. Any delivery redesign needs its own failure and recovery tests.
- Preserve the portfolio-first lock order used by ledger, import, and reconciliation writes, along with organization filters on portfolio and child records. Test concurrent requests with the same idempotency key and competing writes against the same balance.

## First vertical slice

Use `/portfolios/[portfolioId]` and `GET /api/v1/portfolios/{portfolio_id}/dashboard`.

1. The web route passes `portfolioId` to the overview. Extract the typed `getDashboard` operation for overview, reconciliation, and simulation. Keep legacy screens on the same read path and preserve refresh after a committed mutation, including a delayed write that completes after navigation. Both composition paths share session state and navigation during migration.
2. The browser-side API helper uses the same-origin proxy. Move `positions_json` and the dependencies needed by both handlers out of `app.main` before registering the router. Move the companion `/positions` endpoint with `/dashboard` so both call the same projection. `main.py` imports and registers the router. The handlers use the session dependency and existing actor context, then perform `require_portfolio` before reading entries and prices. Keep the existing projection and its `ATLAS_DASHBOARD_AS_OF` behavior together inside the portfolio module during the pilot. Extract a dedicated persistence adapter when it can isolate I/O without duplicating those queries.
3. Return the same statuses, including the existing resource-level 404 for a portfolio outside the actor's access, JSON decimal strings, price provenance, and incompleteness indicators. Cover missing and stale prices, late responses from a previously selected portfolio, direct entry to reconciliation and simulation, and reload behavior. Check that requiring fresh quotes still withholds the portfolio total when appropriate.

## Migration sequence

Start each PR from the integrated baseline for its dependencies. Each PR should be independently reviewable and reversible by reverting its code changes. Use the repository branch format and Conventional Commits. Keep schema, API, and message compatibility through all stages. Assign one owner at a time to edits of `app/main.py`, worker registration, and the workspace layout. Parallel PRs can prepare feature internals and tests, then rebase their composition changes in the agreed merge order.

| Stage | Scope and prerequisites | Exit criterion and rollback |
| --- | --- | --- |
| 1. Establish the baseline | Inventory URLs, fallbacks, authenticated requests, endpoint responses, task names, migration imports, and UI focus/preference behavior. Review the dashboard redesign as it lands and record any failing checks. Add characterization coverage only for material gaps, such as an untested deep link or response used by the pilot. | Record the base revision and baseline for the API, contracts, web, and browser checks. Revert characterization changes independently. |
| 2. Pilot the API dashboard | After 1, create portfolio router and dashboard query around the existing projection and authorization. Review `app/main.py`, `ledger.py`, and the positions tests. Keep transaction behavior, router paths, and response semantics stable. | API tests confirm auth, position parity, and missing/stale quote behavior. Compare the affected runtime route methods, paths, statuses, and response shape with the baseline. Revert the router registration and extraction in one change. |
| 3. Pilot the web overview | After 1, extract the existing request behavior and overview UI into reusable boundaries. Add the explicit overview route and common workspace composition while remaining routes use the existing entry path. The API contract stays stable, so 2 and 3 can be developed independently; run the combined slice before migrating additional features. | Web build and types pass. E2E checks cover switching portfolios, direct entry, history, masked values, stale quotes, and heading focus. Revert the new route together with its registration and shell changes so the catch-all resumes serving it. |
| 4. Portfolio lifecycle | After 2 and 3, move list/create/detail from `app/main.py` to the portfolio module and extract the web portfolio index from `portfolio-app.tsx`. Move session and OIDC handlers to identity with existing cookie and callback behavior. | Verify list/create, grants, OIDC and logout, browser history, and localized preferences. Revert route and index registration with their composition changes. |
| 5. Ledger and activity | After 2 and 3, extract the ledger transaction boundary from `app/main.py` and `ledger.py`. Wire manual entries and the activity screen through the new API and web modules. Keep locks, audit/outbox effects, decimal rules, and idempotency. | Verify trades, deposits, atomic replay/conflict, late responses, chronological activity, and keyboard navigation. Revert the route and delegate together. |
| 6. Reconciliation | After 5, move reconciliation endpoints from `app/main.py`, reuse ledger writes for adjustments, and extract the reconciliation screen from `portfolio-app.tsx`. | Verify current-version enforcement, idempotent adjustments, history, and deep links to the resulting entry. Revert to the prior helper and fallback route. |
| 7. Market and analytics | After 5, map list-assets and valuation endpoints into `market` and `analytics`; move the synthetic attribution endpoint and Returns screen into their respective modules after 3. Stage 5 owns the shared `ledger.money` and `position_state` imports consumed by valuation and simulations. Keep snapshot construction and existing observations reproducible. | Verify versioned valuations, pricing sources, stale and missing observations, and clearly labeled synthetic returns. Revert endpoint and screen wiring independently. |
| 8. Imports | After 5, extract preview, confirmation, resume, and history from `app/main.py` and `imports.py`. Keep `tasks.py` registration compatible while delegating to the new module. Move the imports screens and polling after the web pilot. | Verify stale-base rejection, row-level progress after interruption, deduplication, authorization, history restoration, and direct links. Revert code while retaining batch data and queued task signatures. |
| 9. Simulations | After 5 and 7, extract submission, replay, calculation, and the shared attempt lifecycle from `simulations.py` and `app/main.py`. Wire the worker in `tasks.py` and move the simulation screens. Keep the existing report handler callable through the new worker adapter. | Verify frozen inputs, no ledger mutations, stale-attempt rejection, recovery, and simulation links. Revert worker dispatch and handlers together, retaining persisted jobs. |
| 10. Reports | After 9, move creation, read, retry, download, and retention code from `app/main.py`, `reports.py`, and `report_cleanup.py`. Update the worker integration and reports screens, preserving the cleanup CLI and scheduled task. | Verify stable manifests, retry and expiry, download authorization and filename, and cleanup coordination. Revert code together with worker wiring while retaining artifact keys and report rows. |
| 11. Remove transitional paths and enforce boundaries | After 4 and 6–10, confirm that every working URL has an owner and check callers before removing transitional imports. Preserve migration and deployment entry points. | Run full verification against the integrated tree and audit routes and task registrations. Revert cleanup independently if a caller was missed. |

For each stage, record the files and call paths that moved, the public interfaces exercised, and any temporary compatibility paths. If a stage crosses an unplanned contract, schema, deployment, security, or financial boundary, stop that change at the last compatible seam and split out the decision and its validation.

## Implementation record

### 1. Establish the baseline

- The implementation started on `feat/portfolio-dashboard-redesign` at `1edfc24` with the local dashboard redesign in place. Baseline snapshots were taken before editing shared application files.
- The workspace served `/` and `/portfolios/[[...path]]`. Authenticated root requests routed to `/portfolios`. Unknown sections routed to the portfolio overview after session and list resolution. Recognized sections ignored segments beyond their optional detail ID. A portfolio unavailable to the active actor produced the existing workspace message before requesting child resources.
- Captured 35 FastAPI method/path/name registrations, including the schema-hidden OIDC and logout endpoints, and the runtime OpenAPI document with 23 paths. Recorded the three Celery registrations and signatures and the 20 tables in `app.models.Base`; Alembic and the deployment scripts use those existing entry points.
- `docker compose config --quiet`, the API image build, Bun 1.4.5 frozen install, `contracts:check`, production web build, type check, and Playwright Chromium installation passed. Following a Docker daemon shutdown, the frozen baseline API image passed all 78 tests. The browser characterization confirmed the legacy URL and focus behavior and reproduced a lost refresh when an Activity write completed after cross-route navigation.

### 2. Pilot the API dashboard

- Registered the portfolio router with `GET .../positions` and `GET .../dashboard`. Both retain the original session and grant checks and use the dashboard projection with the per-request valuation clock. Shared request-session and serialization helpers were moved out of `app.main`.
- The six position and portfolio integration cases passed, including payload parity, price provenance, missing and stale quotes, and 401/404/grant behavior. The full API suite passed all 79 tests on PostgreSQL and SeaweedFS. Runtime OpenAPI, the 35 registrations, Celery signatures, and SQLAlchemy table inventory matched the baseline.

### 3. Pilot the web overview

- Added explicit `/portfolios/[portfolioId]` composition inside a persistent workspace layout. The optional catch-all and overview use the same portfolio session/controller and typed dashboard operation. Moved the generated API transport, route helper, preferences provider, translations and request preference resolution into `shared/` and `workspace/` modules.
- Guarded late portfolio reads and stale 401 responses by request/session generation. The controller no longer reloads the session on locale changes. Focused browser coverage passed 19/19 across route transitions, delayed commits, unavailable portfolios, quote freshness, preferences, and focus. The new route characterization passed all five cases, including the reverse delayed write which failed against the initial two-page baseline.
- The web production build, TypeScript check, and OpenAPI generation check passed. A baseline E2E attempt passed 47/55 before stale selectors and focus expectations were corrected in the existing suite. Final route integration exposed three heading-focus timing failures; focus now waits for the current portfolio/section read and all 55 integrated E2E cases pass.

### 4. Portfolio lifecycle

- Moved list/create/detail and identity routes into portfolio and identity routers while retaining the existing app composition and OIDC/session cookie behavior. Added an explicit `/portfolios` feature screen and changed the transitional catch-all to a required catch-all after registering the index.
- Seven targeted identity/lifecycle cases passed, including login state validation, callback cookies, session lookup, CSRF enforcement, and logout revocation. The application route/OpenAPI, worker task, and model inventories matched the captured baseline. The web build, type check, and contract check passed. Focused browser checks passed the portfolio history, empty state, localized preference persistence, access failure/retry, and fallback route cases after adjusting tests to the redesigned language/theme controls.

### 5. Ledger and activity

- Moved ledger calculation into framework-free `modules/portfolios/domain.py` and transaction handling into the portfolio ledger module. The router keeps the portfolio-first lock, audit, outbox, idempotency and decimal behavior. The worker import path still creates the same actor context and uses the shared ledger boundary.
- Thirty-eight targeted API cases passed, including concurrent same-key replay, transaction conflicts, audit/outbox, and the existing financial calculations. Runtime OpenAPI, route/task signatures, and table inventory matched the baseline.
- Added a typed Activity screen and API module with scoped write/read requests, delayed-write refresh, chronological entries, validation focus, and hash-target focus. Production build and type check passed after extraction. Post-extraction route-level E2E remains to be rerun with the full web suite.

### 6. Reconciliation

- Moved reconciliation reads and writes into the portfolio module. Adjustments continue through the ledger write boundary under the same portfolio-first lock and idempotency contract.
- Thirteen targeted reconciliation, simulation, and analytics API cases passed after this extraction, with route metadata and model inventory still matching the baseline.
- Added a typed reconciliation screen and API module for version checks, adjustments, history, and entry deep links. The final full E2E suite passed 55/55, including reconciliation history, deep links, mobile focus, and the reverse delayed-write refresh.

### 7. Market and analytics

- Moved asset listing and time/version-aware price/FX selection into `modules/market`; moved valuation snapshots, synthetic attribution reads, and their HTTP adapters into `modules/analytics`. Pure valuation, attribution, and freshness calculations remain Decimal-based and free of web, ORM, task-queue, and storage adapters. The valuation's ledger reads continue using the portfolio money and position helpers.
- Extracted Returns into `features/returns` with an explicit route and the same screen in the transitional catch-all. It retains the typed same-origin read, session-scoped retry, hidden-value formatting, provenance, incompleteness, and missing-FX messaging.
- Runtime OpenAPI and all 35 route registrations matched the baseline after extraction. The focused Returns, routing, and accessibility E2E run passed 15/15 against the local Keycloak/API and production Next build. Final PR review found an unimported value in the missing-instrument valuation branch; the import is now present and a regression test confirms that the snapshot stays incomplete while preserving cash. The targeted case passed 1/1 and the final API suite passed 82/82.

### 8. Imports

- Moved the CSV parser and batch worker service into `modules/imports/service.py`; moved preview, history, detail, confirmation, and resume adapters into `modules/imports/router.py`. The worker task still registers as `app.tasks.process_import_batch` and uses the same portfolio lock, ledger idempotency key, and row progress state.
- CSV parsing now raises the framework-neutral `InvalidInput`; the HTTP adapter maps it to the same 422 detail response, and the worker handles row-level validation without importing FastAPI. The initial review caught the FastAPI dependency in this shared module; it was removed and all import tests passed again.
- The feature now owns typed preview, history, detail, confirmation, and resume screens and polling. Its keyed workflow provider keeps pagination and selected-file state through list/detail navigation. Existing preview identity and portfolio base-version checks remain unchanged.
- The full API suite passed 81/81, covering stale-base rejection, authorization, row progress, and resume. The full E2E suite passed 55/55, including real import-history restoration and the delayed preview/mutation regressions.

### 9. Simulations

- Moved frozen-input submission and replay into `modules/simulations/service.py`, with pure Decimal calculations in `modules/simulations/domain.py`. Moved the shared lease, attempt claiming/finalization, retry, and analytics worker adapter into `modules/analytics/jobs.py`, so both simulations and reports use the same stale-attempt gate. `tasks.py` calls that adapter under the unchanged task name and signature.
- Added explicit simulation list/detail routes and a feature-owned workflow provider. The submission path still checks the portfolio revision under the portfolio lock, freezes valuation and price inputs, and writes no ledger entries.
- The full API suite passed 81/81, including replay, immutable inputs, retry, stale-attempt rejection, and no-ledger-mutation cases. The full E2E suite passed 55/55, including the real frozen-trade simulation and mocked recovery after route navigation.

### 10. Reports

- Moved report manifest, idempotent submission, status serialization, artifact rendering, and retention settings into `modules/reports/service.py`; moved download/status/retry/submission adapters into `modules/reports/router.py`; moved bounded artifact cleanup into `modules/reports/cleanup.py`.
- The shared analytics worker adapter dispatches report jobs to the report artifact service while preserving the artifact key, checksum, expiry, and attempt lease behavior. The `app.tasks.cleanup_expired_report_artifacts` schedule and `app.report_cleanup_cli` entry point remain stable.
- The first extracted-router test run found a missing `Response` import; after fixing it and updating mocks to target their owning adapters, the full API suite passed 81/81, including manifest replay, download authorization and checksum, expiry, cleanup failure recovery, and download/cleanup locking. All nine focused report recovery, expiry, and download browser cases passed; the full E2E suite passed 55/55.

### 11. Remove transitional paths and enforce boundaries

- `app.main:app`, `app.models.Base`, Alembic metadata loading, `app.tasks` registration, and the report cleanup CLI remain the composition and deployment entry points. Removed the transitional `app.imports`, `app.simulations`, `app.reports`, `app.report_cleanup`, `app.valuation`, `app.attribution`, `app.ledger`, and `app.security` forwarding modules after migrating production callers and tests to their context modules.
- Simulation-to-report coordination uses the documented `features/reports/index.ts` public interface; the boundary check rejects cross-feature imports through internal files.
- Added `scripts/check_architecture_boundaries.py` for pure-domain adapter imports, HTTP imports from worker/service modules, shared-to-feature imports, and cross-feature imports outside documented public entry points. The check passes on the repository. Temporary negative fixtures for each boundary failed with the expected violations, confirming the guard is active.
- Contract, route, worker-task, and model inventories remained exact: runtime OpenAPI matched the captured baseline, all 35 registrations matched, the three Celery task names matched, and SQLAlchemy still registers 20 tables. No schema or data migration was introduced. The full E2E suite passed 55/55 against the production Next build, local API, and Keycloak demo.
- Migration checks used isolated databases: fresh-schema parity reported 186 columns, 81 constraints, 77 indexes, and 21 relations including Alembic's version table; an existing-head copy preserved schema and rows; and a populated revision `0004` upgrade preserved schema/data parity and queued-report retention state.

## Verification

Run these checks on the baseline, repeat the applicable checks for each stage, and run the full suite against the integrated tree.

```sh
# Repository root, with Docker running
docker compose config --quiet
docker compose -p atlas-test -f compose.test.yaml build test-api
docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest -q

# apps/web, with the pinned Bun version and a seeded Compose demo for E2E
bun install --frozen-lockfile
bun run contracts:check
bun run build
bun run typecheck
bun --bun run playwright install chromium
bun run test:e2e

# Repository root
python3 scripts/check_architecture_boundaries.py
```

- **Contract.** `contracts:check` validates generation from the YAML. API integration cases should exercise the implementation for auth, errors, decimals, binary reports, and preview/confirm behavior. Record the route inventory and the expected HTTP metadata before extraction; investigate unexpected differences even if the TypeScript generation check passes.
- **Persistence and jobs.** Use isolated databases for migration checks. Verify fresh create and upgrade from current schema with preexisting records. Compare tables, columns, constraints, and indexes on both paths. When model files move, load every mapped model before Alembic accesses metadata or autogenerates a revision. Exercise duplicate delivery, pending and retried messages with the previous payload format, and confirm that an obsolete attempt cannot complete a newer one. Use the fixtures and recovery tests under `apps/api/tests/integration/`.
- **Browser behavior.** Run the regression, accessibility, imports, reconciliation, returns, and recovery specs in `apps/web/tests/e2e/`. Manually check keyboard navigation, heading focus, 320 CSS pixel reflow, language fallback with persistence, and hidden monetary values across route transitions. Test a write started in the catch-all that completes after navigation to a migrated route, and the reverse. Verify that inaccessible portfolio links cannot render portfolio information.
- **Dependency rules.** Starting with the pilot, check the boundaries for migrated files at review. Add focused checks using existing runtimes when the import rules stabilize. Check that Python domain imports stay framework-free and worker modules avoid HTTP adapters. Check that web shared code has no feature imports and feature code cannot import internals of another feature. Before wrapping up, demonstrate that a forbidden import fails the check. Introduce toolchain changes in their own review if existing mechanisms prove inadequate.
- **Integrated final verification.** `bun run build`, `bun run typecheck`, and `bun run contracts:check` passed. The API image build and final full API suite passed (82 tests); the full production-browser E2E suite passed (56 tests on the latest PR head); `docker compose config --quiet`, runtime contract/route/task parity, and `python3 scripts/check_architecture_boundaries.py` passed. The architecture check also failed as expected against temporary forbidden-import fixtures.
- **Follow-up accessibility verification.** Corrected the activity ledger to localize transaction kinds through shared i18n labels, then passed the web typecheck, production build, OpenAPI contract check, architecture boundary check, and all 10 accessibility E2E tests. The regression asserts the accessible ledger text and document language in both `en-US` and `pt-BR`; the suite also covers Axe WCAG A/AA, skip-link and route-heading focus, keyboard traversal, validation associations, and 320 CSS pixel reflow.

## Decisions and follow-up

- **Route layout and state lifetime — confirmed.** The persistent workspace layout keeps session, preferences, navigation, and delayed request invalidation working across explicit feature routes and the transitional catch-all. The full route/focus E2E suite passed.
- **ORM file layout — deferred.** Model definitions did not need to move for these context extractions. `app.models.Base` remains the sole metadata registry, with 20 mapped tables; isolated migration parity checks passed.
- **Deployment separation — deferred.** The API and worker continue to share the current image and Python package. Task names and signatures remain stable, so a separate worker package is not required by this plan.
- **Screen-reader review — completed for the available browser surface.** The Chrome accessibility tree and keyboard focus were manually inspected on the Portuguese activity route. This exposed the raw English transaction enum in the ledger; the shared translation fix now announces the selected locale, verified by the new E2E regression. The workspace skip link, locale control, navigation, route heading, labeled form controls, and named ledger table were also exposed. Axe and keyboard coverage is recorded above.
- **Report retention policy — accepted.** ADR-0005 leaves new jobs unenrolled under the checked-in defaults; existing jobs with stored deadlines continue to expire. The local demo variables were verified as blank/false. Deployment overrides must be checked before applying the policy to another environment; physical cleanup remains disabled by default.
