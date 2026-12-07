# Atlas Portfolio UI and delivery roadmap

## Objective

Make the local demo easy to follow from portfolio selection through cash reconciliation. The next UI milestone lets an investor see what the portfolio is worth, inspect the transactions behind it, and recover from an import or reconciliation problem. The first analytics milestone explains the change in portfolio value after reconciliation. Simulations and reports follow once their data and calculation inputs can be reproduced.

This roadmap follows the [product README](../README.md), the [technical specification](../README-TECHNICAL.md#technical-specification), and the [financial acceptance scenarios](../README-TECHNICAL.md#acceptance-scenarios). The [local delivery plan](atlas-local.md) records the first delivery. Its historical locale instructions predate the current [en-US-only project policy](../AGENTS.md#project-language).

## Starting point

The current local checkout has Keycloak sign-in, scoped portfolios, deposits, purchases, sales and fee records, CSV review and processing, positions with fictional prices, cash reconciliation, and a portfolio-scoped import history. The signed-out introduction and authenticated shell start at the [root page](../apps/web/app/page.tsx). Portfolio destinations use URL-owned sections and load their own required data through the [workspace component](../apps/web/app/portfolio-app.tsx). Historical valuation, FX, attribution, simulations, and reports are still pending below.

The checked-in [OpenAPI contract](../packages/contracts/openapi.yaml) provides a dashboard, ledger list, import creation/lookup/history, and reconciliation history. Historical valuation and FX, attribution, simulations, and reports need their own contracts. The current reconciliation compares a statement against current ledger cash at the recorded revision; historical reconciliation still needs a ledger-as-of contract. Portfolio access is enforced by the server.

The working tree observed during planning includes accessibility and Keycloak theme changes. Use the integrated version of these changes as the UI baseline and re-run its checks before measuring improvements.

## Information architecture

| Destination | Proposed URL | First view and action |
|---|---|---|
| Sign-in | `/` | Short product overview, fictional demo disclosure, and **Sign in** through Keycloak. Preserve the signed-out error and focus behavior. |
| Portfolios | `/portfolios` | Accessible portfolio list with name and base currency. **Create portfolio** is the empty-state and list action. After creation, open Overview and offer **Record deposit**. |
| Overview | `/portfolios/{id}` | Portfolio name and currency, portfolio value, cash, and position value, followed by valuation quality and the positions table. **Record deposit** when empty and **Record transaction** when funded. |
| Activity | `/portfolios/{id}/activity` | Full local ledger table with effective date, type, instrument, quantity, cash movement, fees, realized result for sales, and source. **Record transaction** opens a dedicated form with Deposit, Purchase, Sale, and Fee choices. |
| Imports | `/portfolios/{id}/imports` | **Upload CSV**. The batch detail at `/portfolios/{id}/imports/{batchId}` supports review, confirmation, processing, and results. Discoverable batch history follows the list API. |
| Reconciliation | `/portfolios/{id}/reconciliation` | Current cash and most recent comparison, statement balance and tolerance, plus prior runs. **Compare balances** records a run. Eligible runs offer a separate **Record fee adjustment** action. |

After sign-in, use a compact app header with portfolio switcher, active portfolio currency, and account controls. Put sign-in introduction copy on the signed-out screen. Use named navigation links with an active state, a skip link, and one main heading per screen. Keep the same destination names and order on narrow screens. On portfolio change, navigate to the matching top-level destination and omit child identifiers from the prior portfolio. Preserve back/forward and refresh behavior in a signed-in session through the URL. The current Keycloak callback returns to the app root. Use the portfolio list as the first signed-in destination, and defer restoring a signed-out direct link until the login flow can preserve a validated same-origin destination. Link from reconciliation to the adjustment's original ledger record when the returned entry ID resolves within the portfolio.

### Overview layout

~~~text
Atlas Portfolio        Portfolio switcher        Account
Overview    Activity    Imports    Reconciliation

Portfolio name · BRL                      Record transaction
Fictional demo data

Portfolio value            Cash            Position value
BRL 217.00                 BRL 145.00       BRL 72.00

Positions
Instrument   Quantity   Average cost   Market value   Price details
Asset        6          BRL 10.20      BRL 72.00      Source · date · version
~~~

At narrow widths, stack the portfolio context and summary, then the positions table. Use named, keyboard-focusable scroll containers for wide tables. Retain the warm neutral and forest-green brand seen in the app and Keycloak work. Use a display face for major headings and legible sans-serif UI text with right-aligned tabular numbers. Use text alongside status color. Review low-fidelity flows at 1440, 768, and 320 CSS pixels before implementation. The first Overview can use tables alone. When a chart is introduced, pair it with a text summary and an accessible table.

### Required states and financial meaning

| Situation | User-visible behavior |
|---|---|
| First load and local failure | Show a named loading state for the current view and a local retry for the failed read. Keep navigation available. Guard against late responses and stale mutation feedback after a portfolio switch. Distinguish an expired session from an unavailable portfolio and a service failure. |
| Empty or incomplete valuation | Distinguish an empty portfolio from an API error and a missing price. Preserve known cash and row-level values. Show an unavailable total where the API returns null, identify missing price rows, and show existing source, reference date, version, and quality per asset. Introduce a stale state when the API defines freshness semantics. |
| Transaction entry | Make currency and input units explicit. Offer supported instruments for the selected currency. Keep decimal strings across the API boundary. Preserve entered fields on rejected writes. Explain conflicts, prevent duplicate submission, and reuse the same idempotency key when retrying an uncertain result with the same payload. |
| CSV review | Show source row, operation, relevant economic fields, validation outcome, duplicate outcome when supplied, and the base revision. Confirmation uses the current batch identity, file and mapping metadata, and base revision. A stale preview prompts a fresh review with the file. |
| CSV processing | Represent preview, queued, processing, completed, partial, and failed states. Poll the visible batch while it is active and refresh affected views once terminal processing is observed. Show row outcomes and preserve the batch URL after refresh. Batch lookup follows portfolio access. Confirmation and resume are restricted to the actor who uploaded the batch. |
| Cash comparison | Display statement cash, ledger cash, signed difference (ledger minus statement), tolerance, and run date and revision. Use **Within tolerance** for a difference within the selected tolerance and **Adjustment recorded** for a run with a linked fee. Keep the original difference visible after the adjustment and record a separate follow-up comparison. |
| Return attribution | Present opening and closing value, deposits and withdrawals, and the price, FX, fee, and income components supported by the data. Link results to inputs. Explain missing data and withhold the definitive total when an essential observation is missing. |

## Delivery order

Each step is sized for one reviewable change. Step 1 establishes the shared layout. Steps 2, 3, and 4 can proceed in parallel using separate screens and agreed shared patterns. Step 5 validates their shared journey before analytics work begins. Steps 6 through 9 depend on the reproducibility rules established in the preceding steps.

| Step | Depends on | Primary area | Review focus |
|---|---|---|---|
| 1. Workspace shell and navigation | Local demo baseline | Next.js routes, session, layout, and shared UI | Scope and navigation safety |
| 2. Overview and Activity | 1 | Valuation, transaction form, and ledger table | Precision and missing data |
| 3. CSV upload and batch detail | 1 | CSV review, confirmation, and recovery | Import safety |
| 4. Reconciliation and adjustment | 1 | Current cash comparison and fee adjustment | Immutable history and revision checks |
| 5. Import history and local demo rehearsal | 2, 3, 4 | Import list contract, end-to-end demo, and accessibility | Authorization and traceability |
| 6. Versioned valuation inputs | 5 | Market observations, FX, and historical snapshots | Financial architecture |
| 7. Explain returns | 6 | Attribution contract and Overview drill-down | Financial correctness |
| 8. Simulate one trade | 7 | Isolated projection and comparison UI | No ledger side effects |
| 9. Reproducible scenario report | 8 | Job state, manifest, and authorized download | Snapshot and report reproducibility |

### 1. Workspace shell and navigation

Use the existing [session proxy](../apps/web/app/api/v1/%5B...path%5D/route.ts), [app CSS](../apps/web/app/style.css), and [en-US catalog](../apps/web/app/i18n/en-US.json). Sketch the primary desktop and mobile flows and agree on focus, typography, spacing, form, status, and table patterns. Specify the shared Activity entry link as `/portfolios/{id}/activity#entry-{entryId}` and move focus to the resolved record after it loads. Implement the portfolio list and shared layout, retaining the existing workflows through the transition. Load each destination's own data. Preserve the same-origin session, CSRF on writes, and private fetches. The current fetch stack is sufficient for this slice. Evaluate shared query caching after route ownership and invalidation needs are visible.

**Exit criteria.** Sign-in, empty state, create and reopen portfolio, refresh, back/forward, logout, and portfolio switching all work. An authenticated direct link to an unavailable portfolio reveals no private details. A stale response cannot populate the current view. Run web checks and route accessibility checks.

**Implementation record · December 6, 2026.** Added the portfolio index, shared signed-in header, route navigation, portfolio-scoped URLs, reload and browser-history handling, and a generic unavailable-portfolio screen. The client checks the authenticated portfolio list before requesting details for a direct route. Navigation moves focus to the destination after an in-app route change. Existing server session and CSRF behavior remains in use.

**Current limits.** Route sections still share one client component rather than separate page components. The OIDC callback returns to the application root and does not restore a requested deep link after sign-in. Import records follow a documented retain-until-portfolio-deletion policy, but the demo has no portfolio deletion endpoint or S3 object deletion adapter.

**Verification.** The web production build, TypeScript check, OpenAPI contract check, and full browser suite passed. Playwright completed 30 tests, including axe checks, keyboard navigation, empty portfolios, route history, unavailable portfolio access, import recovery, and 320 CSS-pixel reflow. The API suite completed with 20 passed. Pytest reported upstream Starlette and botocore datetime deprecation warnings.

### 2. Overview and Activity

Use existing dashboard, assets, and ledger routes. Make the valuation and its quality prominent on Overview. Keep source, date, and version visible per position. Show complete demo activity, with chronological ordering and a visible source. Use an explicit en-US locale and portfolio currency. Use precise formatting that preserves the supported monetary and quantity scales. Preserve the manual transaction validation and concurrency guarantees in the [ledger](../apps/api/app/ledger.py). Defer server pagination and advanced filtering until the ledger contract supports them.

**Exit criteria.** The reference flow shows BRL 145.00 cash, BRL 72.00 position value, BRL 217.00 total, and six units with BRL 10.20 average cost. Activity exposes the BRL 6.20 realized result for the sale. Removing its price leaves cash visible and the aggregate valuation unavailable. Repeat the duplicate submission and portfolio switching regression tests, including mutation responses. Run web checks and API positions and trade integration tests.

**Implementation record · December 7, 2026.** Overview now shows portfolio value, cash, position value, position quantity and average cost, price source/date/version, and valuation quality. Dashboard prices use the two-business-day freshness rule: stale quotes retain row-level evidence but make the position and portfolio totals unavailable. Activity shows every ledger entry in effective-date and sequence order, its source, cash movement, fees, and realized sale result. Formatting uses en-US and passes decimal strings to currency formatting without a JavaScript `Number` conversion. Successful writes refresh the currently selected destination after a late response; stale feedback from another destination is suppressed.

**Verification.** The API financial oracle test passed for BRL 145.00 cash, BRL 72.00 positions, BRL 217.00 total, six units, BRL 10.20 average cost, and BRL 6.20 sale result. Missing-price integration coverage verifies cash remains visible and total is unavailable. E2E checks cover the complete chronological ledger, duplicate submission, delayed mutations and portfolio switches, and a large decimal value. The full 30-test browser suite and 20-test API suite passed.

### 3. CSV upload and batch detail

Use the portfolio-scoped import endpoints. Design review and result screens around the server's state and row outcomes. Save the batch locator in the URL and let the existing lookup restore it. Bind confirm and resume to the visible portfolio and batch. Add authorized action flags to batch detail so a granted reader can inspect outcomes while only the uploader sees allowed actions. Keep the existing server authorization on each action. Define a resume prompt for interrupted work, with a test for the worker recovery path.

**Exit criteria.** Exercise invalid and duplicate rows, stale preview, processing and reload, partial results, a granted reader, and safe recovery. Confirm and resume remain scoped to the actor and batch. Run web checks and existing API import tests, extending them for action flags.

**Implementation record · December 7, 2026.** Import previews route to `/portfolios/{id}/imports/{batchId}` and restore through the server lookup after reload. Review and result tables expose source line, external ID, operation, date, economic fields, row validation or duplicate errors, row outcome, and base revision. Detail responses include actor-specific `can_confirm` and `can_resume` flags; each mutation retains its server-side actor, portfolio, and batch checks. Interrupted processing can be resumed by the uploader without duplicating already applied rows.

**Verification.** API tests cover invalid and duplicate rows, stale previews, processing interruption and resume, idempotent row effects, authorized read-only viewers, action flags, and batch URL lookup. The browser test reopens preview and partial batches from history after a new Atlas session; the state regressions verify late preview and polling responses do not cross portfolios. Full browser suite: 30 passed. Full API suite: 20 passed.

### 4. Reconciliation and adjustment

Use current cash comparison semantics, field-associated validation, and an explicit, reviewable fee action. Keep original reconciliations and their revisions visible. The current fee API deduplicates by reconciliation but can apply a fee after an unrelated ledger mutation. Define a revision conflict for a new adjustment and check it under the portfolio lock, preserving a successful replay of an adjustment already recorded. Provide a fresh comparison when the original revision has changed. Coordinate the ledger entry anchor or detail URL from Activity using the existing adjustment entry ID.

**Exit criteria.** Show BRL 146.00 ledger cash against a BRL 145.00 statement, record one BRL 1.00 fee, then record a zero-difference comparison and retain both runs. An eligible difference exceeds tolerance and has no recorded adjustment. Verify that a negative difference does not offer a fee, a revision conflict asks for a new comparison, and a repeated request creates one fee. Run web checks and API reconciliation tests covering the conflict and replay.

**Implementation record · December 7, 2026.** Reconciliation history displays ledger and statement balances, signed ledger-minus-statement difference, tolerance, date, revision, and adjustment state. A positive difference above tolerance can create one linked fee. New adjustments validate the recorded revision while holding the portfolio lock; an already recorded adjustment replays before the revision check. An outdated comparison is labeled stale and does not offer an adjustment, including after reload. Its Activity link opens and focuses the exact ledger row.

**Verification.** API integration tests confirm BRL 146.00 against BRL 145.00, one BRL 1.00 adjustment, a second zero-difference run, preserved history, a 409 after a revision change, and replay without duplicate fees. Browser tests cover the full flow, negative differences, stale comparisons after reload, and focus handoff to the linked row. Full browser suite: 30 passed. Full API suite: 20 passed.

### 5. Import history and local demo rehearsal

Start the history contract with an authorized portfolio-scoped list, stable ordering, and an explicit pagination and retention policy. Return batch summaries suitable for history and link to each existing batch resource. Add actor or filename information only if the contract can supply safe, authorized metadata. Run the full demo and collect screenshots for desktop and mobile. Validate VoiceOver announcements for navigation, form errors, batch state transitions, and reconciliation. Rehearse restart with persisted data and an isolated fresh demo when the environment allows it.

**Exit criteria.** Reopen a preview and a completed or partial batch from history after a new session. Other organizations cannot list or open them. The baseline demo reconciles end to end, the adjustment link focuses the correct Activity entry, and the workspace has no page-level horizontal scrolling at 320 CSS pixels. Record the results of API, browser, axe, manual keyboard, zoom, and screen-reader checks.

**Implementation record · December 7, 2026.** Added `GET /portfolios/{id}/imports` with bounded offset pagination, deterministic `created_at DESC, id DESC` ordering, outcome counts, actor-scoped action flags, and safe summaries that omit file hashes, filenames, storage keys, actor IDs, and transaction payloads. The response declares `until_portfolio_deletion`. The Imports screen links back to preview, completed, and partial batch details. The chosen policy is to retain import history through portfolio lifetime.

**Verification.** API history tests cover stable ties, pages and bounds, metadata allowlisting, preview/completed/partial summaries after a renewed session, and cross-organization 404s. Browser E2E completed the import/re-login/reopen journey, the reconciliation journey, and focus handoff. Axe passed on signed-out, Overview, Activity, Reconciliation, Imports, and mocked import detail states. Keyboard flow and page-level horizontal overflow at 320 CSS pixels passed. Desktop and mobile captures are in `apps/web/test-results/stage-5-import-history-desktop.png` and `apps/web/test-results/stage-5-import-history-mobile.png`. Full browser suite: 30 passed. Full API suite: 20 passed.

**Limitations.** The app has no portfolio deletion endpoint or S3 delete adapter, so object cleanup at portfolio deletion is not implemented and cannot be verified; uploaded objects remain in local object storage until an external cleanup/reset. The full browser journey used the existing persistent demo stack; API integration tests used an isolated test database. VoiceOver/manual screen-reader announcements were unavailable. A manual Chrome zoom check at 200% and 500% found no page-level horizontal overflow; at 500% the positions table remained internally scrollable. Automated axe, keyboard, reflow, and zoom checks do not establish WCAG conformance.

### 6. Versioned valuation inputs

Define the initial synthetic asset and FX series, market calendar, quote direction, precision, date and knowledge-cutoff semantics, and freshness rules. Define the snapshot manifest with portfolio revision, observations and versions, calculation version, and coverage by instrument. Preserve prior versions when a price is revised. Use the [market and valuation rules](../README-TECHNICAL.md#technical-specification) to specify data states before adding a period selector.

The current ledger accepts instruments in the portfolio's base currency. Use an isolated synthetic analytics fixture for the foreign-stock example. Live attribution for a foreign holding depends on a later settlement and cross-currency ledger design. Confirm the supported withdrawal and income treatment before exposing those rows.

**Exit criteria.** Fixed fixtures reproduce historical valuations for the same manifest. Original and revised observations remain distinguishable. Missing FX and stale prices have explicit contract states. Verify against independent decimal fixtures and existing positions integration tests.

**Implementation record · December 7, 2026.** Added append-only FX observations and immutable valuation runs and position snapshots. The synthetic policy is weekday-only with no holiday table, 21:00 UTC reference observations, and a two-business-day freshness limit. FX direction is quote currency per one base currency unit. `POST /portfolios/{id}/valuations` locks the authorized portfolio, bounds the ledger entries by `valuation_at`, selects observation revisions known by `knowledge_cutoff`, stores a canonical manifest and hash, and replays an identical manifest. The scoped GET returns the stored result without recalculation. The inactive USD fixtures remain outside the BRL ledger; missing and stale observations have explicit per-position coverage. The rules and trade-offs are in [ADR-0001](../docs/adr/0001-versioned-valuation-manifests.md).

**Verification.** Decimal unit and integration checks cover stable historical reconstruction, replay, original versus revised price versions at different knowledge cutoffs, stale and missing prices, and inactive USD fixtures. API tests cover the authenticated and CSRF-protected create route, timestamp validation, replay, audit trail, stored retrieval, and portfolio scoping. Combined focused Stage 6/7 API checks: 28 passed. The local Postgres database was upgraded from its previous schema to `0003_versioned_valuations`; `alembic current` reported the new head and all three valuation tables were present. OpenAPI generation/check, TypeScript, and production web build passed.

**Limitations.** The market series is fictional and the weekday calendar has no exchange holidays. `created_at` is Atlas's knowledge time, not a provider publication time. There is no provider ingestion or price revision UI. The migration was run on the local database at the prior revision and on a fresh test Postgres database; no concurrent duplicate-creation stress test was run. The API uses the portfolio row lock and unique manifest constraint for duplicate protection.

### 7. Explain returns

Specify an attribution response over the valuation inputs before implementing its UI. Add **Explain returns** from reconciliation and Overview when a supported dataset exists. Use the isolated demo for the foreign-stock example. Start with additive monetary components in portfolio currency, render them as a labeled bridge and table, and show the source and calculation method for each component. Agree on flow timing, fee treatment, and the price/FX interaction convention before extending the demo to positions that change throughout the period.

**Exit criteria.** The example explains BRL 50.00 from price and BRL 22.00 from currency. A BRL 2.00 fee leaves BRL 70.00 net gain. A BRL 100.00 deposit changes portfolio value while net gain remains BRL 70.00. Missing FX marks the result incomplete and withholds a definitive total. API results, table, and optional chart agree.

**Implementation record · December 7, 2026.** Added a contract-first attribution response and a fixed-quantity Decimal method: price effect uses starting FX, FX effect receives the interaction, explicit fees are deducted, supported income is added, and external flows remain separate from investment gain. The isolated inactive USD fixture supplies the exact synthetic example. Overview and Reconciliation link to an accessible Returns page with component formulas, source and version evidence linked to observation IDs, the income assumption, deposit timing, and portfolio value bridge. The page labels the example as fictional and separate from the selected portfolio. A paired missing-FX response marks the result incomplete and returns no definitive gain or portfolio value change. Rounding residuals are assigned to FX so displayed components remain additive. See [ADR-0003](../docs/adr/0003-constant-quantity-return-attribution.md).

**Verification.** Decimal tests cover BRL 50.00 price, BRL 22.00 FX, BRL 2.00 fee, BRL 70.00 investment gain, a BRL 100.00 external flow, and a cent-rounding regression. API integration assertions compare the component sum, ending value, sources, and missing-FX state. The Playwright Returns journey passed, including axe and 320 CSS-pixel reflow. OpenAPI generation/check, TypeScript, and production build passed.

**Limitations.** This screen explains the isolated sample; it does not claim a return for the selected portfolio. It supports a constant quantity and explicit period-end flow only. The current ledger cannot distinguish distributions from deposits, so real income attribution and changing-position periods remain unsupported; time-weighted and money-weighted returns are not calculated.

### 8. Simulate one trade

Add a portfolio-scoped simulation flow for one hypothetical purchase or sale. Accept submissions asynchronously with HTTP 202, expose a status resource, and persist the versioned portfolio, pricing inputs, costs, and calculation rules with the result. In the UI, label the scenario as a simulation and show inputs, fees, cash, and concentration before and after. Explain invalid lots, insufficient cash, or incomplete data using the simulation result. Start with the market and currency rules already verified for valuation.

**Exit criteria.** An accepted simulation explains quantity, fee, residual cash, and weights. Rejected inputs identify the rule. The portfolio version, ledger, and cash are identical before and after the run. Repeat the scenario against its frozen inputs and compare results.

**Implementation record · December 7, 2026.** Added portfolio-scoped HTTP 202 simulation jobs backed by the transactional outbox and persisted attempt leases. Each run freezes the valuation manifest, portfolio revision, eligible same-currency prices, positions, cash, explicit fee, instrument precision, and calculation/rule versions. Decimal results explain accepted, rejected, and incomplete outcomes, including cash and concentration before and after. The UI keeps the job ID in the route for refresh/recovery, supports retry after transient polling errors, and repeats a completed run against its original frozen inputs. Simulation workers have no ledger write path. See [ADR-0002](../docs/adr/0002-attempt-gated-analytics-jobs.md).

**Verification.** Unit/API coverage checks fixed-decimal inputs, accepted purchase, insufficient cash and other rule outcomes, attempt gating, asynchronous status, portfolio and organization scope, replay against the same manifest, and no change to portfolio revision, ledger, or cash. The complete browser flow verifies the accepted result, concentration, replay, rejection, unchanged ledger, 320 CSS-pixel reflow, and axe checks. Final full API suite: 64 passed. Final full browser suite: 36 passed.

**Limitations.** Simulation v1 uses fictional fixtures, supports only currently eligible same-currency instruments, and requires an explicit fee; it does not submit or model a real order, infer a fee schedule, or stress-test concurrent job workers. The UI's last-job recovery uses best-effort session storage; if storage is disabled and a response arrives after navigating away, there is no simulation-history list to rediscover that job.

### 9. Reproducible scenario report

Add an asynchronous report contract with status, authorized download, and a manifest that records the portfolio revision, period, sources, calculation version, assumptions, and data gaps. Reuse job status UI where the simulation and report state contracts align. Show preparing, ready, failed, and expired states with recovery actions defined by the contract.

**Exit criteria.** An authorized analyst can retrieve a report and reproduce it from its manifest. Revised prices keep their own report identity, and cross-organization retrieval follows the existing isolation policy. Failed or retried jobs never publish a misleading or duplicate report.

**Implementation record · December 7, 2026.** Added asynchronous, portfolio-scoped scenario reports generated only from completed simulations. Each deterministic JSON artifact embeds its source simulation's frozen manifest and result, portfolio revision, period and knowledge cutoff, versioned sources, calculation versions, assumptions, data gaps, and canonical hash. Private downloads are authorized and checksum-verified; retry uses a new attempt while preserving the source manifest. Report IDs are URL-addressable and status, retry, expired, download, and regeneration states are recoverable in the UI. The Next.js same-origin proxy preserves `Content-Disposition` and `Cache-Control` so the authorized response downloads as an attachment. See [ADR-0004](../docs/adr/0004-simulation-scenario-reports.md).

**Verification.** API tests cover reproducible manifests, revised-price identity, CSRF, organization and portfolio isolation, authorized checksum-verified downloads, idempotency, retry attempts, and explicit expiration. Browser tests cover successful and rejected simulation, report creation, navigation/recovery, failed retry, expired regeneration, download contents, keyboard focus, axe, and 320 CSS-pixel reflow. Final full API suite: 64 passed. Final full browser suite: 36 passed. OpenAPI contract check, standalone TypeScript check, and production build passed.

**Retention policy status · December 7, 2026.** The proposed lifetime is 30 consecutive days from first successful artifact publication. Approval remains pending in [ADR-0005](../docs/adr/0005-report-artifact-retention.md); this duration is not active. Keep `REPORT_RETENTION_DAYS` blank and `REPORT_CLEANUP_ENABLED=false` until the policy is approved. Existing jobs remain unenrolled, including a queued job that completes or retries after activation. New jobs snapshot the configured duration at creation. Import-file retention remains separate.

**Implementation prepared while approval is pending.** Migration `0005_report_retention` stores the nullable enrollment snapshot and indexes expiry scans. Only a successful current attempt sets the persisted UTC deadline, after the artifact is published. Status changes to `expired` and download returns HTTP 410 at `now >= expires_at`, independent of physical cleanup. Authorized manifests, checksums, simulation inputs, and results remain available for reproduction. Regeneration creates a new report ID and deadline from the same frozen simulation. Cleanup is bounded, rechecks the job and key under a row lock shared with downloads, treats an absent object as success, and preserves its manifest and checksum. CLI execution and the periodic scheduler require an explicit cleanup enablement and a positive configured duration; dry-run remains the default. See the [retention operations runbook](../docs/operations/report-retention.md).

**Verification · December 7, 2026.** `git diff --check`, `npm run contracts:check`, `npm exec -- tsc --noEmit`, and `npm run build` passed. The focused API report and cleanup-CLI command `docker compose -p atlas-report-retention -f compose.test.yaml run --rm test-api python -m pytest -q tests/integration/test_reports_api.py tests/unit/test_report_cleanup_cli.py` passed **12 tests**. The full API command `docker compose -p atlas-report-retention -f compose.test.yaml run --rm test-api python -m pytest -q` passed **73 tests** with 38 upstream deprecation warnings from Starlette and botocore. The isolated SeaweedFS integration test verified a read-only cleanup preview, physical deletion of an expired fictional report object, repeat/missing-object safety, and authorized manifest/checksum retrieval; CSV, active, simulation, and legacy objects remained intact. The standalone CLI preview `docker compose -p atlas-report-retention -f compose.test.yaml run --rm test-api python -m app.report_cleanup_cli --dry-run --batch-size 10` returned `candidates=0 cleared=0 skipped=0 failed=0`. The focused browser command `PLAYWRIGHT_BASE_URL=http://localhost:3000 npm run test:e2e -- tests/e2e/report-recovery.spec.ts` passed **9 tests**. The seeded isolated full browser command `npm run test:e2e` passed **38/44**. Its six remaining failures are the CSV validation alert assertion, four reconciliation scenarios, and the simulation completion scenario; all report-recovery cases passed in that run. The original persistent demo database remains at Alembic revision `0004_analytics_jobs`; no physical cleanup was run against its storage volume.

**Limitations.** The 30-day policy and cleanup activation remain pending the maintainer's decision. Manual VoiceOver validation was unavailable. The six non-retention browser failures above remain unresolved. If session storage is disabled and report creation returns after navigating away, the job cannot be rediscovered because report history is not implemented.

## Deferred capabilities

- Rebalancing and historical replay follow single-trade simulation and require dated prices, a benchmark, lots, costs, and execution timing. Show cash, deviations, drawdown, and recovery from the same reproducible inputs.
- Consolidated views require a permission-aware portfolio selection, deduplication across groups, explicit base currency, and coverage for FX. Portfolio administration requires a verified role and permission matrix.
- Indirect exposure requires versioned fund composition and coverage. Distribution reconciliation requires entitlement and receipt rules. Promote both after source coverage and accounting conventions are verified.

## Verification and sequencing

Run from the repository root with local dependencies installed. Start the demo and load fictional fixtures using the [README's local environment instructions](../README.md#local-environment).

~~~sh
git diff --check
(cd apps/web && npm run contracts:check)
(cd apps/web && npm run build)
(cd apps/web && npm exec -- tsc --noEmit)
(cd apps/web && npm run test:e2e)
docker compose -p atlas-test -f compose.test.yaml build test-api
docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest -q
~~~

Use the existing [browser reconciliation journey](../apps/web/tests/e2e/reconciliation.spec.ts), [state regressions](../apps/web/tests/e2e/react-regressions.spec.ts), and [accessibility checks](../apps/web/tests/e2e/accessibility.spec.ts) as the starting suite. Update selectors to follow visible tasks as they move to dedicated routes. Keep a real-stack sign-in and reconciliation path alongside mocked edge states.

**Final verification · December 7, 2026.** `git diff --check` passed. `npm run contracts:check`, `npm exec -- tsc --noEmit`, and `npm run build` passed in `apps/web`. The complete real-stack Playwright suite passed **36/36**. The isolated API suite using `docker compose -p atlas-final-api -f compose.test.yaml run --rm test-api python -m pytest -q` passed **64 tests**; pytest reported 24 upstream deprecation warnings (Starlette `BlockingPortal` and botocore `datetime.utcnow`). The local migration head is `0004_analytics_jobs`. Manual keyboard, axe, responsive reflow at 320 CSS pixels, and Chrome zoom at 200% and 500% were recorded; VoiceOver/manual screen-reader validation remains unavailable. The import retention policy is retain-until-portfolio-deletion by user choice; report retention remains pending.

Use short-lived branches named `<type>/<lowercase-kebab-case-description>` and review each step independently. The workspace and UI slices can be reverted independently once their compatibility with the preceding release is checked. For additive API and schema work, preserve old clients and retained data so the prior UI can be deployed while the new contract remains available. Use isolated test data for migrations and rehearse recovery before shipping a schema change. Local Git is available. GitHub CLI authentication failed during planning, so review steps can run locally until remote access is available.

When a step is split, added, reordered, or moved to the backlog, update its dependencies and exit criteria in this file in the same change. Keep the step number stable in links and record the reason in the change that edits the plan. This roadmap serves as the entry point for the post-demo work alongside the local delivery record.
