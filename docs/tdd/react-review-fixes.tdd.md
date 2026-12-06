# React Review Fixes: TDD Evidence

## Source plan

No plan file was provided. The user journeys below came from the React review findings.

## User journeys

1. As an investor, I want an immediate repeat submit to create one ledger entry, so that a double-click cannot duplicate a transaction.
2. As an investor, I want the selected portfolio to remain visible when an older request finishes, so that I do not see or act on another portfolio's data.
3. As an investor, I want import status polling to leave portfolio data alone, so that polling does not trigger unrelated API reads.
4. As an investor, I want the application to use en-US only, so that its interface follows the project's language requirements.

## Task evidence

| Behavior | Test | RED evidence | GREEN evidence |
|---|---|---|---|
| Prevent repeated ledger submissions | `apps/web/tests/e2e/react-regressions.spec.ts` · `creates one ledger entry when the form is submitted twice immediately` | Two POST requests were observed. | One POST request observed; test passed. |
| Ignore stale portfolio responses | `apps/web/tests/e2e/react-regressions.spec.ts` · `keeps the selected portfolio visible when an older request finishes late` | Portfolio A replaced selected Portfolio B after its delayed request completed. | Portfolio B remained visible; test passed. |
| Avoid refreshes on import polls | `apps/web/tests/e2e/react-regressions.spec.ts` · `does not refresh portfolio data for each import status poll` | Dashboard reads increased from 1 to 4 during polling. | Dashboard read count remained at 1 over two status polls; test passed. |
| Expose only en-US | `apps/web/tests/e2e/react-regressions.spec.ts` · `offers only the en-US interface` | The locale selector was present. | `html[lang]` is `en-US` and no locale selector is rendered; test passed. |

The RED run was `PLAYWRIGHT_BASE_URL=http://localhost:3001 npm run test:e2e -- tests/e2e/react-regressions.spec.ts`; all four tests failed on those expected behaviors. The same command passed all four tests after the fixes.

## Additional verification

- `npm run build` — PASS; Next.js compiled, type-checked, and generated the production routes.
- `npx tsc --noEmit` after the build — PASS.
- `npm run contracts:check` — PASS; generated TypeScript types match the OpenAPI contract.
- `npm run test:e2e -- --list` — PASS; Playwright discovered all nine E2E tests.
- `git diff --check` — PASS.

## Coverage and known gaps

The web package currently defines only the Playwright E2E runner and has no coverage script or unit-test runner. Overall statement/branch coverage was not measured, so the workflow's 80% coverage target is not evidenced. The regression tests exercise the four reviewed behaviors; the existing full E2E suite was not run because its authentication flow is fixed to the Docker web service on port 3000, while the regression run used a separate development server with mocked API responses.
