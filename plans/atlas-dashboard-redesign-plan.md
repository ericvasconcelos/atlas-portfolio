# Atlas Portfolio Dashboard Redesign Plan

**Status:** Implemented on `feat/portfolio-dashboard-redesign`; type and OpenAPI contract checks pass.

## Objective

Redesign the existing Atlas Portfolio web interface as a modern portfolio dashboard. Use Atlas Core as the main visual language and apply Atlas Insight's denser evidence and data-quality treatment to analytical screens. Use Atlas Horizon's market context only when the selected portfolio has supported, relevant data for it.

The redesign is a presentation and interaction change. Preserve the current portfolio workflows, route behavior, API contracts, financial rules, and authorization boundaries.

## Approved direction

- Blue-petrol, turquoise, and pale neutral surfaces. Keep positive and negative colors semantic and pair them with text or symbols.
- An Atlas mark that combines an abstract A with a market movement. Keep the wordmark legible at desktop and mobile sizes.
- A responsive sidebar with clear active-route state, a portfolio selector, and the existing destinations.
- Calm overview cards, denser analytical details where they help explain data quality and evidence.
- Light and dark themes, US English (`en-US`), Brazilian Portuguese (`pt-BR`), and Spanish (`es`). Detect browser language when no explicit preference exists, use en-US as fallback, and persist user preferences.
- Restrained icons, consistent typography with tabular financial numerals, subtle transitions, loading skeletons, clear empty and failure states, and a control to hide portfolio values.

## Scope

Redesign the signed-out introduction, portfolio index, portfolio workspace shell, Overview, Activity, Returns, Imports, Reconciliation, Simulation, and Reports. Restyle existing forms and tables as shared components without changing their behavior or data model.

Implement shared visual tokens and components for layout, navigation, cards, buttons, fields, tables, status and quality labels, skeletons, and responsive states. Add the three locale catalogs and language preference to the existing UI copy flow. Add persisted theme and value-visibility preferences.

At planning time, `apps/web/app/design-proposals/` was an isolated visual prototype. Its static values and charts were not portfolio data. The selected visual direction was integrated and the route was removed. Do not use the old hard-coded sample values as portfolio data.

## Exclusions

- No API, OpenAPI, database, worker, authorization, or financial-calculation changes.
- No new return, allocation, risk, benchmark, or time-series calculations in the browser.
- No market index strip unless an existing supported data source and response expose relevant observations for the selected portfolio. Current contracts and overview data do not provide a portfolio history series.
- No claim that the isolated synthetic Returns example represents the selected portfolio or actual investment performance.
- No claim of WCAG conformance from automated checks alone.

## Current implementation findings

- `apps/web/app/portfolio-app.tsx` is a client component of about 1,860 lines. It owns URL-derived portfolio destinations, navigation links, async data loading, mutations, focus changes, and the screen markup. The existing shell and route state are functional. Keep behavior intact while extracting only shared visual components that reduce styling duplication.
- Navigation is currently a horizontal `workspace-navigation` list. It already derives destinations from the current portfolio and sets `aria-current="page"`. Reuse these URL targets for the sidebar instead of creating a second navigation state model.
- Overview already renders portfolio value, cash, position value, positions, average cost, price source and reference date, version, quality, and an incomplete state. Keep the API's unavailable totals unavailable. The technical specification states that stale or missing required price/FX data must remain explicit and cannot be presented as a definitive portfolio total.
- Returns is a labeled, isolated synthetic price/FX example. Activity contains the ledger and transaction entry. Reconciliation records the statement comparison, revision, tolerance, and history. These existing semantics should gain clearer visual hierarchy without new calculations.
- Import, Simulation, and Reports include asynchronous states, errors, and retry or recovery actions. Preserve their URL-owned job and batch state, polling behavior, idempotency, and current feedback.
- `apps/web/app/style.css` is a global stylesheet with fixed light colors and broad selectors. Introduce semantic CSS custom properties and update selectors carefully to avoid changes outside the intended UI.
- `apps/web/app/i18n/config.ts` imports only `en-US.json`. `apps/web/app/atlas-page.tsx` passes that catalog to the client component, and `apps/web/app/layout.tsx` hard-codes `<html lang="en-US">`. Localization therefore needs a deliberate catalog-selection path and matching document language.
- At planning time, `apps/web/app/design-proposals/page.tsx` and `proposals.css` demonstrated three visual variants, theme toggling, locale selection, hidden values, responsive layout, reduced motion, and illustrative static data. These were prototype-only behaviors and have since been removed.
- `apps/web/package.json` pins Next.js 16.5.0, React 19.2.4, and TypeScript 5.8.3. It has no installed icon, chart, or theme package. The existing local Next.js docs confirm `cookies()` and `headers()` are asynchronous request-time APIs in this version. Reading them from a root layout changes rendering to request-time dynamic. The locale/theme implementation should keep that rendering and cache impact explicit.
- `plans/atlas-ui-roadmap.md` records the original screen sequence and completed portfolio flows. It contains old visual and locale wording that should be reconciled with the new approved design direction during documentation cleanup.

## Acceptance criteria

1. Signed-in users can reach every existing destination from the responsive sidebar. Active navigation reflects the current URL, portfolio switching retains correct route semantics, and browser back, forward, refresh, and focus behavior continue to work.
2. The Overview uses the Atlas Core hierarchy and only displays existing API values. It retains currency, fictional-data disclosure, price source/date/version, quality, stale state, and incomplete-total behavior.
3. Returns, Activity, Reconciliation, Imports, Simulation, and Reports use denser Insight patterns where evidence or statuses matter. Each screen retains its existing supported data, errors, permissions, loading states, and recovery actions.
4. Light and dark themes are legible, use the same semantic status meaning, and persist across reloads. The initial theme behavior is documented in the implementation, and switching themes does not change calculations or content.
5. All visible product copy, including form errors, loading messages, empty states, job states, navigation, and accessible names, has equivalent `en-US`, `pt-BR`, and `es` entries. When there is no saved selection, choose a supported browser language or fall back to `en-US`. Persist an explicit selection and set the document's `lang` to the active locale.
6. Hiding values masks currency balances and monetary amounts across the workspace, including tables and activity rows, without exposing them through accessible names or secondary display text. The choice persists and does not alter underlying values or percentages.
7. At 1440, 768, and 320 CSS pixels, the shell and controls reflow without page-level horizontal overflow. Wide data tables use named, keyboard-focusable scroll regions where necessary.
8. Loading skeletons preserve layout and have accessible busy/status handling. Empty, unavailable, error, stale, and incomplete states remain visually distinct. Transitions are subtle and disabled or reduced when `prefers-reduced-motion` requests it.
9. Keyboard users can operate navigation, preference controls, forms, tables, and responsive navigation. Focus is visible and moved only where the existing route behavior requires it. Charts, if any are introduced from existing supported data, include a text summary and table alternative.
10. The prototype route and its synthetic sample values are removed from user-facing navigation and are not used as production portfolio data. Project documentation describes the approved design and the supported interface languages.

## Proposed component and state boundaries

- Keep `portfolio-app.tsx` responsible for route-specific data, workflow mutations, and domain-facing page content.
- Extract a shared `WorkspaceShell` around the existing route content. It owns the sidebar, responsive menu state, portfolio/account controls, preference controls, and page-content landmark.
- Add small presentational components for `MetricCard`, `DataQualityBadge`, `SourceStamp`, `EmptyState`, `LoadingSkeleton`, `ErrorState`, and common table wrappers. Keep API values and domain decisions in their existing owners.
- Store semantic design tokens in `style.css` under light/dark theme selectors. Use the tokens across shared components and screens instead of adding a second unscoped visual system.
- Add a locale catalog selector that keeps catalog structure consistent across locales. Prefer server-readable preference resolution for the initial document locale; if using Next request headers or cookies, account for their asynchronous request-time behavior and avoid putting private data in shared caches. A client-only locale switch must update both visible copy and `<html lang>` without leaving stale copies in the DOM.
- Persist only non-sensitive preference values for theme, locale, and whether values are hidden. Do not persist portfolio balances as part of the preference mechanism.
- Use the current URL as the source of truth for the active destination. Do not introduce a client-side navigation index that can disagree with the URL.

## Implementation stages

### 1. Establish tokens, preferences, and the shared dashboard shell

Replace the prototype-only design tokens with application-level semantic light and dark tokens. Build the Atlas mark and wordmark in the app header. Extract the current workspace context, portfolio selector, account controls, and route links into a responsive shell. Add persisted theme, locale, and hidden-value preferences with localized control labels. Keep the signed-out introduction and authenticated shell in the existing route structure.

**Depends on:** current prototype and existing route shell.

**Exit conditions:** existing destinations remain reachable and URL-driven. Sidebar works at desktop and mobile widths. Preference state survives refresh. Locale fallback, persisted selection, document language, and focus states work without exposing financial data.

### 2. Apply Atlas Core to Portfolio index and Overview

Restyle the portfolio list and overview with a calm hierarchy, concise metric cards, clean position table, currency labels, and visible data quality/source evidence. Keep the existing overview contract as the value source. Add loading skeletons matching each content region and retain current no-portfolio and incomplete states.

**Depends on:** Stage 1.

**Exit conditions:** portfolio create/select/refresh flow remains unchanged. A stale price or missing FX never produces a definitive total. Currency values preserve decimal precision and use locale-aware presentation only.

### 3. Apply Atlas Insight to analytical and reconciliation screens

Restyle Activity, Returns, and Reconciliation. Establish clear visual grouping for ledger rows, synthetic example disclosures, balance comparison and tolerance, revision, price evidence, and incomplete states. Do not add new analytics or reinterpret synthetic Returns as selected-portfolio results. Use the Horizon market strip only if an existing supported response has relevant, sourced data. Otherwise omit it from the integrated UI.

**Depends on:** Stages 1 and 2.

**Exit conditions:** transaction entry, statement comparison, adjustment history, exact ledger linking, and all source/quality semantics remain available. No current API behavior changes.

### 4. Extend the shell and shared states to Imports, Simulation, and Reports

Bring the remaining operational screens into the same component and token system. Restyle queued, processing, partial, failed, rejected, unavailable, and retry states. Keep job and batch URLs, polling, actor restrictions, manifest details, and report download behavior unchanged.

**Depends on:** Stages 1 through 3.

**Exit conditions:** a user can complete the existing import, single-trade simulation, and scenario-report journeys with identical server-side authorization and immutable input semantics.

### 5. Complete responsive and accessibility review, then reconcile docs

Review every screen at 1440, 768, and 320 CSS pixels. Verify keyboard use, visible focus, status announcements, table alternatives, contrast in both themes, and reduced motion. Remove the isolated proposal route after the integrated screen is ready. Update the UI roadmap and README language/design descriptions so they match shipped behavior.

**Depends on:** Stages 1 through 4.

**Exit conditions:** shared navigation and workflows are consistent across routes; prototype-only copy and values are absent from the application; documentation distinguishes supported behavior from future work.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| The current client component combines route state, API requests, and screen markup. A broad rewrite could break data loading or mutation timing. | Introduce shared shell and presentational components incrementally. Preserve route parsing, request effects, focus handling, and mutation functions while changing markup around them. |
| A new color system can make incomplete and stale values look definitive. | Keep the existing status text and source/date/quality data. Review financial content states separately in both themes. Do not infer completeness from color or client calculation. |
| Translation catalogs can drift or miss asynchronous error and validation copy. | Use the `en-US` catalog shape as the type contract, require matching keys in every locale, and review every route and status state in all three languages. |
| Locale selection in the root layout can force request-time rendering and change caching behavior. | Use Next.js 16 async request APIs only after checking their effect on layout rendering. Resolve the preference narrowly if possible and never share private portfolio data across requests. |
| Hidden values can leave amounts in table labels, hidden DOM, assistive text, or error summaries. | Route all monetary presentation through one visibility-aware formatter/presenter and inspect rendered and accessible output. Keep the preference separate from calculation state. |
| The approved Horizon concept suggests market context that the current portfolio API may not support. | Do not synthesize market strips or portfolio trend charts. Revisit only when a sourced contract and data-quality rules exist. |
| Locale-aware currency formatting may alter punctuation or presentation precision. | Keep decimal strings and calculation rules intact. Use locale formatting only at the display boundary and preserve instrument/currency precision rules. |
| The old roadmap describes a different palette and language policy. | Update the roadmap after integrated behavior ships and retain its flow and finance acceptance criteria. |

## Verification checklist

Use the commands documented for the existing web app, adapting to installed tools:

- `cd apps/web && bun run contracts:check` confirms the contract remains unchanged and valid.
- `cd apps/web && bun run build` checks the production frontend build.
- `cd apps/web && bun run typecheck` is documented in the README. Confirm the script exists in `package.json`; if unavailable, use the installed TypeScript compiler with `./node_modules/.bin/tsc --noEmit` and record that the documented script is absent.
- `cd apps/web && bun run test:e2e` covers existing browser journeys when the seeded demo stack and Chromium are available. Update or add coverage for route preservation, locale and theme preference reload, hidden values, and desktop/mobile navigation only as authorized by the implementation workflow.
- Manually inspect the authenticated workspace at 1440, 768, and 320 CSS pixels in light and dark themes. Check the overview with complete, stale, incomplete, and empty data; review Activity, Returns, Reconciliation, Imports, Simulation, and Reports in all locales.
- Run keyboard and screen-reader spot checks for responsive navigation, preference controls, forms, async progress, and chart/table alternatives. Automated checks alone do not establish WCAG conformance.
- Review `git diff --check`, ensure only intended frontend/catalog/documentation files changed, and confirm no API, database, financial-calculation, generated-contract, or fixture changes were introduced.

## Decisions already made

- Atlas Core is the overall base; Insight informs analytical screens.
- Horizon's market strip is conditional on supported relevant evidence.
- Supported interface locales are `en-US`, `pt-BR`, and `es`, with browser-language fallback and persisted explicit selection.
- The logo direction combines an abstract A with market movement.
- This stage changes visual presentation and interaction while preserving the existing product and financial rules.

## Resolved implementation choices

- Store locale, theme, and hidden-value choices in preference cookies readable during server rendering. Resolve an unset locale from `Accept-Language`, with `en-US` fallback.
- Follow the system theme until the user explicitly chooses light or dark; persist the explicit selection.
- Use an accessible overlay drawer for mobile navigation and remove the isolated proposal route after integration.
- The current supported response has no relevant portfolio market series, so omit the Horizon strip.

## Implementation and verification record

- Implemented the integrated dashboard shell, semantic light/dark tokens, Atlas mark, sidebar, responsive drawer, preference controls, locale catalogs, hidden-value masking, localized number and date presentation, and loading skeletons.
- Preserved the URL-driven routes and existing API, financial calculation, permissions, synthetic Returns disclosure, and source/quality behavior.
- Removed `apps/web/app/design-proposals/` after integrating the approved direction.
- Verified with the web TypeScript check, `contracts:check`, production build, and all 50 Playwright scenarios; all passed. The authenticated scenarios used a temporary Chromium-only host mapping because `localhost:3000` resolves to another app in this environment. No services were restarted or changed. A later manual Chrome accessibility-tree and keyboard review is recorded in the [architecture plan](atlas-architecture-plan.md); native VoiceOver was not evaluated.
