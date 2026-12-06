# Atlas local implementation plan

The first milestone is to open Atlas, sign in with a demo account, create a BRL portfolio, and record BRL 200. After restarting the services, the same portfolio must still show BRL 200. This path exercises the interface, authentication, API, and persistence.

See the [product scope](../README.md) and [acceptance criteria](../README-TECHNICAL.md#acceptance-scenarios). This plan proposes names, ports, and commands for implementation. The current directory contains the specification and ECC configuration.

## Preparation

From the Atlas root, check the history and environment.

~~~sh
git status --short --branch
git log -1 --oneline
docker --version
docker compose version
~~~

The expected initial commit `258ac88` was not available in this checkout. `git status --short --branch` reports that the directory is not a Git repository; a search found no other Atlas checkout under the personal Projects directory. Do not invent a replacement history. The implementation and checks can run locally; create Conventional Commits only after the original repository metadata is restored or the project is deliberately initialized.

## Delivery stages

Each item is a reviewable change. When it is complete, record the command you ran, the observed result, and anything still pending. Follow the [commit conventions](../AGENTS.md#commits).

| Order and dependency | What to build | Acceptance criteria |
|---|---|---|
| 1. Local environment | Create `apps/web` with Next.js, `apps/api` with FastAPI, and PostgreSQL with Alembic. Add `compose.yaml`, an example configuration, and startup instructions at the root. Wait for the database, run one migration, then start the API. | Start from scratch and with existing volumes. The home page queries the API and shows database availability. When the database is stopped, the interface reports that it is unavailable. |
| 2. Session and portfolio · depends on 1 | Define the OpenAPI contract alongside the TypeScript client in `packages/contracts`. Configure local OIDC, a server-side session, two fictional organizations, and portfolio creation and retrieval. | Create a portfolio in the browser. Sign in as a user from another organization and verify the API rejects access, including direct use of the ID. |
| 3. Deposit · depends on 2 | Record the deposit in the immutable ledger with authorization, idempotency, a transaction, an audit record, and an outbox event. Use decimals, explicit currency, and JSON strings. | Deposit BRL 200. Repeat the same request with the same key and verify there is one entry. Changing the amount with the same key must cause a conflict. Restart and verify the balance. |
| 4. Purchases and sales · depends on 3 | Define precision, rounding, calendar, and demo prices. Implement fees, average cost, and transactional validation of cash per portfolio. | Run the financial scenario below. In a separate test, use BRL 100 to attempt two purchases of BRL 80 in different assets. Exactly one must succeed, leaving a balance of BRL 20. |
| 5. Import · depends on 4 | Add local S3-compatible storage, Redis, an outbox publisher, and a Celery worker. Show a preview, row-level errors, and confirmation bound to the file, mapping, and portfolio version. | Change the portfolio after preview and require a new review. Stop a batch after its second of three rows, resume it, and verify each effect occurred once. |
| 6. Positions and dashboard · depends on 4 | Use reproducible fictional prices with a date, source, and version. Show cash, positions, and portfolio value in an accessible table. | Verify the same values in the API and interface. Remove a price and check that the value is marked incomplete. Test keyboard navigation. |
| 7. Reconciliation and demo · depends on 5 and 6 | Compare the ledger with a statement, record adjustments, and preserve each reconciliation. Automate the flow with Playwright and document the actual commands. | With BRL 146 in the ledger and BRL 145 on the statement, record the missing BRL 1 fee. Verify a zero difference and access to both reconciliations. Repeat the demo from a clean installation. |

After stage 4, import and dashboard work can proceed in parallel once the positions contract is defined. To undo a stage, revert its isolated change and confirm the previous acceptance criteria still pass. For database changes, rehearse recovery on a copy of the data and check schema compatibility before rolling back the application.

## Running the first delivery

With Docker running, use these commands from the project root. The local Compose project exposes the interface on localhost port 3000 and the API on localhost port 8000.

~~~sh
docker compose config --quiet
docker compose up -d --build
docker compose ps
curl -fsS http://localhost:8000/health/ready
~~~

Wait for the services to become healthy. Check the contract at `http://localhost:8000/docs`. To investigate failures, run `docker compose logs --tail=100`. To test persistence, run `docker compose down` and then `docker compose up -d`, keeping the named PostgreSQL volume.

## Financial path for the first demo

Use a new portfolio for each path, whether entered manually or through CSV. Compare results with the [reference example](../README-TECHNICAL.md#acceptance-scenarios).

| Action | Expected result |
|---|---|
| Record a BRL 200 deposit | Cash of BRL 200 |
| Buy 10 units at BRL 10 with a BRL 2 fee | Cash of BRL 98 and average cost of BRL 10.20 |
| Sell 4 units at BRL 12 with a BRL 1 fee | Cash of BRL 145, 6 units, and realized gain of BRL 6.20 |
| Value the 6 units at BRL 12 | Position value of BRL 72 and total portfolio value of BRL 217 |

To test the mismatch in stage 7, repeat the path in another portfolio and import the sale without the BRL 1 fee. The ledger will show BRL 146 cash while the statement shows BRL 145. Record the fee as an adjustment and reconcile again. Cash should return to BRL 145 and portfolio value to BRL 217, with both reconciliations available.

## Commands for stages 2–7

Stages 1–7 are implemented in the local Next.js, FastAPI, PostgreSQL, Keycloak, SeaweedFS, Redis, and Celery stack. The active Alembic revision is `0002_delivery_schema`. The interface defaults to US English (`en-US`) and also supports Brazilian Portuguese (`pt-BR`). The original stage commands below remain as a reproducible guide; actual commands and results are recorded under Delivery record. Browser tests use synthetic accounts and create their own portfolios so they can be repeated.

### Baseline check

From the Atlas root:

~~~sh
docker compose config --quiet
docker compose up -d --build
docker compose ps
curl --retry 10 --retry-all-errors --retry-delay 1 -fsS http://localhost:8000/health/ready
curl -fsS http://localhost:3000/api/status
docker compose exec -T api alembic current
open http://localhost:3000
~~~

Both HTTP endpoints should report a connected database. Alembic should report `0002_delivery_schema (head)`. The API reference is available at [localhost:8000/docs](http://localhost:8000/docs).

### Stage 2 · Session and portfolio

**Codex prompt.** Use `$ecc-feature-dev`, `$contract-first`, and `$security-review` to implement stage 2 of `plans/atlas-local.md`. Add local OIDC, server-managed sessions, demo organizations and users, portfolio creation and retrieval, and the verification commands in this section.

Use OpenAPI as the source for the generated TypeScript contract in `packages/contracts/`. Choose a local OIDC provider and record the callback and issuer configuration. Keep tokens on the server and derive organization membership from the authenticated identity. Authorize each portfolio operation. Add a repeatable seed command for local demo data and document how to sign in with the two demo identities.

Deliver `apps/web` scripts `contracts:generate`, `contracts:check`, and `test:e2e`. The contract scripts should use a pinned generator and compare generated output with the checked-in contract. The Playwright configuration should accept `PLAYWRIGHT_BASE_URL` and default to the local demo. Add `compose.test.yaml` with a dedicated PostgreSQL instance and a `test-api` service. Its test setup applies migrations and uses fixtures on the test database. Run all API integration tests through that service.

~~~sh
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose exec -T api alembic current
docker compose exec -T api python -m app.seed_demo
docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest tests/integration/test_portfolios.py
(cd apps/web && npm ci && npm run contracts:generate && npm run contracts:check)
(cd apps/web && npm exec -- playwright install chromium)
(cd apps/web && npm run test:e2e)
open http://localhost:3000
~~~

**Accept.** Create and reopen a BRL portfolio in the browser. Verify the other organization cannot retrieve it, including when an authenticated request supplies its ID. Cover unauthenticated requests and session logout. Verify localized forms and user-facing errors in US English and Brazilian Portuguese.

### Stage 3 · Deposit

**Codex prompt.** Use `$ecc-feature-dev` and `$python-testing` to implement deposits for stage 3. Add the ledger migration, enforce authorization and idempotency, and verify the BRL 200 scenario after restarting the services.

Use decimal amounts and currency codes in the domain and string amounts in JSON. Scope idempotency to organization, actor, and operation. Persist the ledger entry, balance effect, audit record, outbox event, and idempotency result in one transaction. Record the outbox rows at this stage so the publisher added in stage 5 can consume them.

~~~sh
docker compose up -d --build
docker compose exec -T api alembic current
(cd apps/web && npm run contracts:generate && npm run contracts:check)
docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest tests/integration/test_deposits.py
(cd apps/web && npm run test:e2e)
docker compose down
docker compose up -d
curl --retry 10 --retry-all-errors --retry-delay 1 -fsS http://localhost:8000/health/ready
open http://localhost:3000
~~~

**Accept.** Post BRL 200. Replay the identical request with the same key and verify one entry and one balance effect. Supply a different amount with that key and expect HTTP 409. After the restart, reopen the same portfolio and verify BRL 200.

### Stage 4 · Purchases and sales

**Codex prompt.** Use `$ecc-feature-dev`, `$postgres-patterns`, and `$python-testing` to implement purchases and sales for stage 4. Cover fees, average cost, and concurrent purchases with the amounts in the financial path.

Agree on precision, rounding, units, and treatment of fees before coding. Lock the portfolio inside the transaction, recheck its cash and holdings, and update balances and the ledger atomically. Exercise concurrency against PostgreSQL using separate connections.

~~~sh
docker compose up -d --build
docker compose exec -T api alembic current
(cd apps/web && npm run contracts:generate && npm run contracts:check)
docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest tests/unit/test_trade_calculations.py tests/integration/test_trades.py tests/integration/test_trade_concurrency.py
(cd apps/web && npm run test:e2e)
open http://localhost:3000
~~~

**Accept.** The reference purchase leaves BRL 98 cash and a BRL 10.20 unit cost. After the sale, verify BRL 145 cash, six units, and a BRL 6.20 realized gain. In a separate portfolio, start with BRL 100 and submit two concurrent BRL 80 buys for different assets. Exactly one succeeds and BRL 20 remains.

### Stage 5 · CSV import

**Codex prompt.** Use `$ecc-feature-dev`, `$redis-patterns`, and `$error-handling` to implement stage 5. Add upload, preview, confirmation, and recovery after worker interruption. Verify row outcomes and deduplication in PostgreSQL.

Add Compose services `storage`, `redis`, `outbox`, and `worker`, plus isolated equivalents for integration tests where needed. Bind confirmation to the file hash, mapping version, and portfolio revision. Persist row progress and commit each row's effect and deduplication record together. Include a synthetic CSV fixture with three rows and make the interruption test use a deterministic test fixture.

~~~sh
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 storage redis outbox worker
(cd apps/web && npm run contracts:generate && npm run contracts:check)
docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest tests/integration/test_imports.py tests/integration/test_import_recovery.py
(cd apps/web && npm run test:e2e)
open http://localhost:3000
~~~

**Accept.** Review row errors before confirming. If the portfolio changes after preview, require a new preview. Interrupt processing after the second of three rows, resume, and verify each accepted row has one effect and remains traceable to its source.

### Stage 6 · Positions and dashboard

**Codex prompt.** Use `$ecc-feature-dev`, `$frontend-a11y`, and `$react-testing` to implement stage 6. Show cash, positions, and total value using reproducible demo prices, with source, date, and completeness visible.

Use the agreed positions contract from stage 4. Keep demo prices and their versions reproducible. Format values using en-US conventions and the portfolio currency. Add a keyboard-accessible table and expose missing prices explicitly.

~~~sh
docker compose up -d --build
docker compose exec -T api python -m app.seed_demo
(cd apps/web && npm run contracts:generate && npm run contracts:check)
docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest tests/unit/test_valuation.py tests/integration/test_positions.py
(cd apps/web && npm run test:e2e)
open http://localhost:3000
~~~

**Accept.** The reference portfolio has BRL 145 cash, BRL 72 in positions, and BRL 217 total. Verify the API and interface agree. Exercise the missing-price state with a fixture and navigate the English-labeled table using only the keyboard.

### Stage 7 · Reconciliation and end-to-end demo

**Codex prompt.** Use `$ecc-feature-dev`, `$e2e-testing`, and `$verification-loop` to implement stage 7. Preserve each reconciliation, record compensating entries, and verify the full journey against a fresh local database.

Record the statement balance, ledger revision, difference, and adjustments for each reconciliation. Add a complete Playwright scenario and document setup, seeded accounts, teardown, and troubleshooting.

~~~sh
docker compose up -d --build
(cd apps/web && npm run contracts:generate && npm run contracts:check)
docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest
(cd apps/web && npm run test:e2e)
~~~

For a clean rehearsal using the same local ports, pause the demo stack and start a Compose project with a separate database volume. Run the cleanup and restart commands even when an earlier check fails.

~~~sh
atlas_rehearsal="atlas-rehearsal-$(date +%s)"
docker compose stop
docker compose -p "$atlas_rehearsal" up -d --build
curl --retry 10 --retry-all-errors --retry-delay 1 -fsS http://localhost:8000/health/ready
docker compose -p "$atlas_rehearsal" exec -T api python -m app.seed_demo
(cd apps/web && npm run test:e2e -- tests/e2e/reconciliation.spec.ts)
docker compose -p "$atlas_rehearsal" down
docker compose up -d
~~~

**Accept.** Import the sale without its BRL 1 fee. Compare the BRL 146 ledger balance with the BRL 145 statement, post the fee adjustment, and verify zero difference on the next reconciliation. Both reconciliations must remain available, and the final portfolio value must be BRL 217.

### Commands used throughout development

Use `docker compose logs --tail=100 api web` to investigate local failures and `docker compose exec -T api alembic current` to confirm the database revision. After code changes, `docker compose up -d --build` applies pending migrations before starting the API. Use `docker compose down` to stop the demo while keeping its named volumes. Verify the previous stage before moving to the next one.

## Delivery record

The stage acceptance criteria above are complete. The full API suite finished with 12 passed; the final browser suite finished with 5 passed on both the existing database and a new isolated Compose project. The OpenAPI generation check passed. Pytest emitted six upstream deprecation warnings from Starlette and botocore. Run Compose commands from the repository root and npm commands from apps/web.

### Stage 1 · Local environment

**Commands run:** `docker compose config --quiet`; `docker compose up -d --build`; `curl -fsS http://localhost:8000/health/ready`; `docker compose stop db`; `GET http://localhost:3000/api/status`; `docker compose start db`.

**Observed result:** The API reported a connected database. With PostgreSQL stopped, the home status endpoint returned HTTP 503 and {"status":"unavailable","database":"unavailable"}. PostgreSQL recovered, and Compose also started a separate empty database during the clean rehearsal.

**Pending:** None.

### Stage 2 · Session and portfolio

**Commands run:** `docker compose exec -T api python -m app.seed_demo`; `docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest -q`; `npm run test:e2e`.

**Observed result:** Seeded two fictional organizations and users. Portfolio creation works in the browser; API coverage confirms another organization cannot retrieve a portfolio by its ID.

**Pending:** None.

### Stage 3 · Deposit

**Commands run:** `docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest -q`; `npm run test:e2e -- --grep 'creates a persistent BRL 200 deposit'`; `docker compose restart api web`; `npm run test:e2e -- --grep 'reopens a persistent BRL 200 deposit'`.

**Observed result:** Replaying the same idempotency key creates one ledger entry; changing the amount returns HTTP 409. A new BRL 200 deposit remained BRL 200 in a new browser after restarting API and web.

**Pending:** None.

### Stage 4 · Purchases and sales

**Commands run:** `docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest -q`; `npm run test:e2e`.

**Observed result:** The reference path records BRL 200, buys 10 units at BRL 10 with a BRL 2 fee, and sells 4 units at BRL 12. It leaves BRL 145 cash, 6 units, BRL 10.20 average cost, BRL 6.20 realized gain, and BRL 217 total value. Concurrent BRL 80 buys against BRL 100 cash produce one success, one conflict, and BRL 20 remaining.

**Pending:** None.

### Stage 5 · CSV import

**Commands run:** `docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest -q`; `npm run test:e2e`.

**Observed result:** CSV preview and upload use local S3-compatible storage. A portfolio change invalidates the preview with HTTP 409. The recovery test stops after two of three rows, resumes the batch, and confirms each effect occurs once.

**Pending:** None.

### Stage 6 · Positions and dashboard

**Commands run:** `docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest -q`; `npm run test:e2e`.

**Observed result:** Positions and dashboard API responses agree; deleting a price marks valuation incomplete. The browser shows the BRL 217 reference value, and keyboard Tab reaches the named positions-table region with a visible focus outline.

**Pending:** None.

### Stage 7 · Reconciliation and clean demo

**Commands run:** `docker compose stop`; `docker rm -f atlas-portfolio-storage-1`; `docker compose -p atlas-rehearsal-final up -d --build`; `docker compose -p atlas-rehearsal-final exec -T api python -m app.seed_demo`; `docker compose -p atlas-rehearsal-final exec -T api alembic current`; `npm run test:e2e`; `docker compose -p atlas-rehearsal-final down -v`; `docker compose up -d storage`; `docker compose up -d`.

**Observed result:** A fresh database migrated to 0002_delivery_schema and seeded successfully. All five browser tests passed. The BRL 146 ledger / BRL 145 statement mismatch was corrected by a BRL 1 fee; the next reconciliation was zero, both runs remained visible, and portfolio value was BRL 217. The original Compose stack and its named data volumes were restored.

**Pending:** None.

No Git metadata is present in this checkout, so no commit was created. The broader roadmap items and current feature limits remain documented in README-TECHNICAL.md; they are outside these seven delivery stages.

## After the first demo

Use the reconciled portfolio to explain the result by price, currency, fees, and deposits. Next, plan simulations that do not change the ledger, risk analysis, and reproducible reports. Validate each improvement against the specification cases. Measure load, failures, and recovery before publication. The local demo uses synthetic data and does not require an AWS account.

