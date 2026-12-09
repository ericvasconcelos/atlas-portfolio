# Atlas shadcn/ui adoption plan

## Outcome and scope

Adopt shadcn/ui primitives throughout the Next.js web app and give each stylesheet an owner. Preserve the Atlas Core visual identity, compact financial layouts, IBM Plex Sans, and all existing workflows. Cover the public home, authenticated workspace, every feature screen, and loading, empty, error, disabled, and unavailable states. Keycloak renders the separate login page through a provider theme. Verify its visual and preference continuity through the authentication journey.

The current web app uses Next.js 16.5, React 19, Tailwind CSS 4, the Tailwind Turbopack loader, and Bun 1.4.5. `apps/web/app/style.css` mixes palettes, global element rules, shell and public layouts, feature layouts, control styles, and responsive overrides. Features already live in `apps/web/features`, and shared UI lives in `apps/web/shared/ui`. Continue that structure and preserve the route and provider lifetimes recorded in the [architecture plan](atlas-architecture-plan.md).

## File ownership and design tokens

| Location | Responsibility |
| --- | --- |
| `apps/web/components.json` and `tsconfig.json` | shadcn CLI configuration for the existing app, with `@/*` rooted at `apps/web`, RSC and TSX enabled, CSS variables enabled, and an empty Tailwind config path for v4. |
| `apps/web/app/globals.css` and `apps/web/shared/styles/` | One global entry imported by the root layout. Keep Tailwind setup, shared Atlas token definitions, self-hosted font faces, document defaults, and any needed theme variant here. |
| `apps/web/shared/ui/` | Registry primitives and small Atlas UI compositions reused across the product. Set the `ui` alias here. Give `cn` an explicit alias under `shared`, with the registry's `clsx` and `tailwind-merge` dependencies. |
| `apps/web/workspace/` and each `apps/web/features/<feature>/` | Component markup, layout utilities and, where necessary, colocated `*.module.css` for complex grids, sticky navigation, focus and scroll behavior, or component-specific states. |

Keep one source of truth for light colors and one for dark colors, and map shadcn semantic Tailwind utilities to the Atlas palette with `@theme inline`. Preserve the existing preference cookie, `data-theme` on `<html>`, explicit light/dark overrides, and the system media query for an unset theme. Map `primary` to the Atlas action color and `accent` to a subtle interaction surface or use explicit Atlas names where existing `accent` utilities mean a different color. Preserve background versus card surface, foreground versus muted text, input border versus divider, focus ring, and separate positive and negative status colors. Use purpose-specific radii and heights from [DESIGN.md](../DESIGN.md). Keep global rule order deterministic in the production Turbopack build. Remove superseded selectors after their call sites migrate.

## Implementation stages

1. **Establish the registry and token layer.** Inspect the installed Next.js CSS and server/client guides. Configure the existing app before running the official CLI from `apps/web` with `bunx shadcn@4.24.1`. Use a supported registry baseline, record the selected base/style, and generate the primitives actually needed. Start with Button, Card, Input, Label, Native Select, Table, Alert, and Skeleton. Use an explicit `components.json` or stage CLI initialization in a disposable directory if default initialization rewrites the incumbent CSS. Retain the Tailwind Turbopack loader, root layout and Bun lockfile. Keep generated source under version control and adapt its variants to Atlas. Verify dependency install, production build and typecheck before broad migration.
2. **Migrate public home and workspace.** Replace CTA and preference control styling with Button variants, the sign-in surface with Card, and locale and portfolio selectors with Native Select. Keep sign-in and navigation links as anchors with Next.js `Link` where present. Keep branded icons, accessible names, skip links, native select behavior, header geometry, sidebar breakpoints, and the current mobile drawer focus contract. Move shell, public home and loading geometry out of the global stylesheet. Adapt the existing skeleton compositions to the registry Skeleton while preserving shimmer, reduced motion, busy/live behavior and the desktop/mobile heading geometry.
3. **Migrate product screens.** Use the same primitives and variant names intentionally across all surfaces below. Preserve native form submissions, `name`, `type`, `step`, `inputMode`, required constraints, labels, refs and ARIA associations. Keep named scroll regions, table captions and headers, row focus and scroll offsets. Use a single keyboard-focusable overflow wrapper per wide table, adapting the generated Table wrapper as needed. Keep error announcements and success/status messages in the existing live regions, avoiding a duplicate `role="alert"` on nested primitives.

   | Feature | Migration inventory |
   | --- | --- |
   | Portfolios list and overview | Creation fields and currency selector, list and overview surfaces, metrics and position evidence table, empty and missing-data states. |
   | Activity | Entry form inputs and selects, primary and quiet actions, ledger table, row deep links and focus. |
   | Imports index and detail | Native file input and error association, preview and history, pagination, confirmations, batch status, and loading rows. |
   | Reconciliation | Decimal fields and corrective action, comparison metrics and history, field errors and pending state. |
   | Returns | Evidence surfaces, table caption, numeric columns, stale and incomplete evidence, and synthetic-data disclosure. |
   | Simulations | Trade fields and selects, submit and report actions, status, result and recovery states. |
   | Reports | Scenario selection, create/retry/download actions, manifest and evidence, expired/failed/pending states. |

4. **Finish migration and verify.** Remove duplicate legacy button, input, panel, table, layout and state CSS once each owner is migrated. Keep behavior-based E2E selectors where possible. Where a test currently depends on CSS classes and an intentional markup change removes them, prefer a role, label, or narrow stable test hook and preserve the original assertion. Review the final diff for dead primitives, competing token palettes, global page selectors, and accidental server/client or route changes.

## Compatibility and acceptance

- Preserve route IDs and links, including extra-segment legacy links, current navigation focus, modal Escape and focus restoration, and 320 CSS pixel reflow. Keep setup and identity views separate from private data.
- Preserve preference hydration and persistence in `en-US`, `pt-BR`, and `es`, system and explicit themes, and value hiding in public and protected navigation. Keep UI text in locale catalogs.
- Preserve OpenAPI-generated types, exact decimal strings and tabular numerals, no-store session transport, CSRF, import idempotency and recovery, and simulation/report job polling and stale-result guards. Keep reconciliation and simulation calculations in their current owners.
- Run `bun install --frozen-lockfile`, `bun run build`, `bun run typecheck`, and `bun run contracts:check` from `apps/web`; run `python3 scripts/check_architecture_boundaries.py` and `git diff --check` from the root.
- Run the full Playwright suite against the seeded local Compose stack. Pay particular attention to `auth-preferences`, `workspace-routing`, `accessibility`, `skeleton-layout`, and the CSV, reconciliation, simulation and report recovery suites. Keep test results independent of deployment claims.
- Inspect rendered public home, workspace overview, a dense table, a validation state, and the mobile menu in desktop and narrow viewports, with both themes represented. Compare key colors, typography, spacing, layout density and visual focus with the baseline. If the full environment is unavailable, record the commands attempted, visual evidence collected and any unverified acceptance cases.

## References

- [shadcn/ui for existing Next.js apps](https://ui.shadcn.com/docs/installation/next)
- [shadcn/ui CLI configuration](https://ui.shadcn.com/docs/components-json)
- [shadcn/ui with Tailwind CSS v4](https://ui.shadcn.com/docs/tailwind-v4)
- [Next.js CSS ownership](https://nextjs.org/docs/app/getting-started/css)

## Implementation record

Completed on 2026-12-09. `components.json` uses shadcn/ui `base-nova` with the existing Tailwind v4 setup. Shared source now includes Button, Card, Input, Label, Native Select, Table, Alert and Skeleton primitives. The public home, workspace controls and all seven feature families use the shared UI layer while keeping native form semantics, localized text, financial formatting and existing route behavior.

The former `app/style.css` entry is now `app/globals.css`, with Atlas tokens in `shared/styles/tokens.css`, shared foundation styles in `shared/styles/atlas.css`, feature-wide patterns in `features/features.css`, and colocated feature/workspace CSS modules for layouts and states. The stronger action color remains the `primary`/`action` token; `accent` represents the subtle interaction surface.

### Verification results

- `docker build --build-arg WEB_ORIGIN=http://localhost:13010 -f apps/web/Dockerfile -t atlas-shadcn-final:feat-shadcn-ui .` passed. The image build runs `bun install --frozen-lockfile`, `bun run contracts:check` and `bun run build`.
- `bun run typecheck`, `bun run contracts:check`, `python3 scripts/check_architecture_boundaries.py` and `git diff --check` passed.
- The full Playwright suite passed: 60 tests against the isolated local stack at `http://localhost:13010`.
- After the final token semantic adjustment, public-home, workspace/CSV and returns axe checks passed again: 3 tests.
- Playwright captures covered the public home, portfolio list and all seven feature screens at 1440px, dark-mode workspace screens and the mobile navigation at 390px and 320px. The viewport document width stayed within the viewport, and the 320px layout wrapped header preferences without obscuring the portfolio selector.

### Follow-up review and audit

The React code review found and the implementation resolved three migration issues: OS-driven `dark:` utilities could override explicit Atlas theme preferences; the public-home skip and wordmark focus outlines used the muted accent surface; and the shared Button minimum height distorted icon button dimensions. A rendered 390px workspace check also found the portfolio create/list panels stayed side by side. The portfolio feature now owns the `850px` stacking breakpoint.

The official installer, `npx impeccable install --providers=codex --scope=project`, reported the project skills were already installed and updated Impeccable to `4.13.2`. The Codex project hook remains in `.codex/hooks.json` and was reviewed by the user. `PRODUCT.md` and `DESIGN.md` already contain the confirmed product and Atlas Core context in `en-US`; both were checked against the current system before the audit.

The Impeccable detector reported no findings for changed UI source, the 1440×900 public home, or the local Keycloak login route. At 390×844 it reported two advisory last-line widows in public-home copy. A 1280×800 scan also marked the 76px display headline as oversized; the rendered 1440×900 view keeps the login action visible, and the size matches the documented display token, so it was retained as an intentional hero treatment. The live Keycloak form showed the Atlas mark and Brazilian Portuguese fields; signing in with the local investor demo account reached the authenticated portfolio screen.

After the final breakpoint change, the Compose web image rebuilt successfully, including frozen Bun installation, contract check, production build, and Next.js TypeScript checking. A separate `typecheck`, architecture-boundary check, and changed-file detector also passed. The previously recorded full Playwright run passed all 60 tests on the isolated test stack; it could not be rerun after the final breakpoint change because the local Docker VM ran out of disk space. PostgreSQL could not write its recovery checkpoint or `postmaster.pid`, leaving the local DB container stopped. The host has no Bun binary; the successful build and type checks ran in the project's Bun 1.4.5 image. No project database volume was deleted or altered during diagnosis.
