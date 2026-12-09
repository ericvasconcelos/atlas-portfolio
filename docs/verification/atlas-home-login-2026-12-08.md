# Atlas Portfolio UI Verification

Date: 2026-12-08

Scope: public home, authenticated workspace entry, Keycloak Atlas login theme, saved locale and color mode, keyboard/focus behavior, contextual placeholders and loading states, and localized SEO metadata.

## Result

The implementation and final checks passed. The final Impeccable audit scored **19/20 (Excellent)** with no outstanding P0, P1, P2, or P3 findings. The Performance score is 3 because no browser performance profile or bundle budget was configured; this is a measurement limit, not a detected regression.

| Dimension | Score | Evidence |
| --- | ---: | --- |
| Accessibility | 4/4 | Playwright axe checks passed; keyboard traversal and skip link focus passed; no automatic focus on normal page navigation; focus returns from the mobile drawer. |
| Performance | 3/4 | Production Next.js build passed; fonts are self-hosted; no performance profile or bundle budget is configured. |
| Theming | 4/4 | Atlas tokens and light/dark variants are shared across app surfaces; rendered detector scans reported no findings. |
| Responsive design | 4/4 | Home, Keycloak login, and workspace checks passed at narrow widths including 320 CSS px, plus desktop screenshots. |
| Implementation integrity | 4/4 | Source scan covered 35 changed UI files; rendered home and Keycloak desktop/mobile scans reported no findings. |
| **Total** | **19/20** | **Excellent** |

## Final Findings

- P0: 0
- P1: 0
- P2: 0
- P3: 0
- False positives: none retained.

The React review found two issues before the final pass. The global first-section rule could add unwanted padding to the new public `<main>`; a scoped reset now keeps the hero padding at zero on desktop and mobile. The sign-in CTA used Next client navigation, which could prefetch the OIDC endpoint and race its state cookie; it now uses a regular document navigation. The focused import-history login regression and the full browser suite passed after the fix.

## Verification Evidence

- `docker compose build web` — passed with Bun 1.4.5; Next.js production build compiled and completed TypeScript validation.
- `docker compose run --rm --no-deps web bun run typecheck` — passed.
- `docker compose run --rm --no-deps web bun run contracts:check` — passed; generated API types match the OpenAPI contract.
- `PW_DISABLE_TS_ESM=1 node_modules/.bin/playwright test` — 58 passed. The full suite covered real login against the local Keycloak realm, public home for visitors and expired sessions, preferences across reload/login/logout, direct private-route access, keyboard/focus, axe, and workspace reflow.
- `PW_DISABLE_TS_ESM=1 node_modules/.bin/playwright test tests/e2e/auth-preferences.spec.ts` — 2 passed after adding the mobile Keycloak viewport assertion and screenshot.
- `PW_DISABLE_TS_ESM=1 node_modules/.bin/playwright test tests/e2e/import-history.spec.ts` — 1 passed after changing the public login CTA to a document navigation.
- API tests — 10 passed; one upstream Starlette `BlockingPortal` deprecation warning.
- `git diff --check` — passed.
- Impeccable `detect --changed` — 35 changed CSS/TS/TSX files scanned; no primary findings. This source mode uses regex matching, so it is not a full parsed-page scan.
- Impeccable rendered scans — public home and local Keycloak login at 1440×1000 and 320×850; no findings.
- Visual artifacts from Playwright: `apps/web/test-results/auth-preferences-public-ho-2bd39-Keycloak-flow-work-together/public-home-desktop.png`, `public-home-320.png`, `keycloak-atlas-login.png`, and `keycloak-atlas-login-mobile.png`.
- Manual review agents: planner review completed; React, accessibility, and security final reviews reported no remaining findings. The security review verified that anonymous direct access to a private deep link ends on the public home without workspace markers or private portfolio data.

## Verification Limits

- Bun is unavailable on the host shell, so Playwright ran with the project's Node Playwright executable and `PW_DISABLE_TS_ESM=1`. Build, typecheck, and contract checks ran inside the project's Bun 1.4.5 Docker image.
- The web package has no lint script. No lint command could be run.
- No coverage runner or threshold is configured for the web tests; coverage is not reported.
- Performance was not measured with Lighthouse or a browser profiling trace.
- Impeccable stored a project-local copy at `.impeccable/audit/2026-12-08T19-00-30Z__atlas-portfolio-public-home-and-keycloak-login.md`. The CLI is not signed in, so the report was not synchronized to an Impeccable account.
- The project hook is installed in `.codex/hooks.json`. Codex has not reloaded to discover it or received first-time approval through `/hooks`.

## Recommended Actions

No code changes remain from this audit. After the next UI change, rerun `$impeccable audit` and keep the project hook enabled once Codex discovers and approves it.

## Follow-up: Workspace Skeletons

- Capped the initial and route-transition skeleton containers at the workspace grid's 1200 px maximum.
- Made page-title placeholders more visible and added a second title line at mobile widths.
- `docker compose build web` — passed; the build also passed `contracts:check` and Next.js TypeScript validation.
- `docker compose run --rm --no-deps web bun run typecheck` — passed.
- `PW_DISABLE_TS_ESM=1 node_modules/.bin/playwright test tests/e2e/skeleton-layout.spec.ts` — 1 passed. The test held the session request to inspect loading at 1920 px and 320 px, asserting container bounds and title placeholders.
- Impeccable `detect --changed` after this follow-up — 37 changed CSS/TS/TSX files scanned with no primary findings; rendered screenshots were reviewed at both widths.
- Visual artifacts: `apps/web/test-results/skeleton-layout-keeps-page-e606a-t-desktop-and-mobile-widths/workspace-skeleton-desktop.png` and `workspace-skeleton-mobile.png`.

## PR Review Follow-up

- The `ecc-code-reviewer` re-reviewed the deep-link session handling, Keycloak theme preference propagation, and final authentication changes. The review found no remaining actionable issues.
- API identity integration and return-path tests — 10 passed, with one upstream Starlette `BlockingPortal` deprecation warning.
- Focused Playwright authentication and workspace-routing tests — 8 passed after the review fixes.
- An earlier isolated Compose run of the full 60-test Playwright suite — 55 passed, 5 failed. The isolated SeaweedFS storage service reported no writable volumes; the host had 1.15 GiB free, and the import-preview API consequently returned HTTP 503. The other failures were a legacy route-mocked workspace test receiving HTTP 403, an OIDC flow timing out late in the suite, and a simulation reporting a stale-price rule. This local run did not provide a full pass; the clean GitHub Actions run after the simulation fixture fix passed all 60 tests.
- The isolated Compose stack used a separate project and database volume. The original local Compose volumes were left intact.
- The first GitHub Actions run at commit `a0ea498` passed 59 of 60 tests. Its only failure was the frozen-trade simulation: the browser used the real current date against fixed synthetic prices, whose `created_at` inherited the CI insertion time, so the worker rejected the stale price. The E2E now pins the browser clock and deposit effective time to the synthetic fixture, and the demo seed gives those prices a fixed knowledge timestamp before the valuation cutoff. The focused simulation test passed locally after aligning the test clock and deposit time. The final [GitHub Actions run](https://github.com/ericvasconcelos/atlas-portfolio/actions/runs/48207703775) at commit `52c2377` passed all 60 Playwright tests; `contracts:check` and both Conventional Commits checks passed as well.
- The seed remains append-only: an existing local ATLS/RIVR version 1 observation keeps its original `created_at`; the fixed timestamp applies when a clean demo database creates the fixture. The original local database was preserved, and GitHub Actions starts with a fresh database.
- Fresh isolated database seed check — passed; newly created ATLS and RIVR fixture rows had `reference_date=2026-12-04T21:00:00Z` and `created_at=2026-12-04T22:00:00Z`.
