# Atlas Portfolio

**Local demo · fictional data**

Atlas helps investors and analysts answer three questions about a portfolio: what is it worth, why did its value change, and what would happen if a trade were made? The demo uses fictional transactions and market data identified by source and date. All orders are simulated.

[Architecture, technology, and development guide](README-TECHNICAL.md)

## Git conventions

After cloning the repository, install the local checks for branch names and commit messages:

~~~sh
bash scripts/install-git-hooks.sh
~~~

Use short-lived branches such as `feat/csv-import` and `fix/cash-rounding`. Commit subjects follow `type(scope): description`. GitHub Actions repeats these checks for pushes and pull requests.

## Local environment

With Docker and Docker Compose running, copy the local demo configuration and start the services from the project root:

~~~sh
cp .env.example .env
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose exec -T api python -m app.seed_demo
curl --retry 10 --retry-all-errors --retry-delay 1 -fsS http://localhost:8000/health/ready
~~~

Open [Atlas Portfolio](http://localhost:3000). Sign in with either local Keycloak account:

- `atlas-investor` / `atlas-investor-demo` belongs to Atlas Investments.
- `copper-analyst` / `copper-analyst-demo` belongs to Copper Peak Research.

The demo supports portfolio creation, deposits, purchases, sales, fee adjustments, CSV preview and confirmation, positions, and cash reconciliation. Its fixed fictional prices are dated and versioned. The API reference is at [localhost:8000/docs](http://localhost:8000/docs).

Compose waits for PostgreSQL, runs Alembic migrations, then starts the API. Local OIDC is provided by Keycloak; SeaweedFS provides S3-compatible file storage for imports; Redis, an outbox publisher, and a Celery worker process confirmed imports. Demo connection values are in [`.env.example`](.env.example). PostgreSQL data uses the `atlas_db` volume, uploaded files use `atlas_files`, and database ports are not published on the host. Keycloak and the S3 endpoint are bound to localhost.

To inspect errors, run `docker compose logs --tail=100`. To stop the services and keep database and file data, run `docker compose down`. To restart them, run `docker compose up -d`.

The first migration preserves the original empty revision and adds the initial domain schema. For the API integration suite, run `docker compose -p atlas-test -f compose.test.yaml build test-api` followed by `docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest -q`. For the browser rehearsal, install Chromium with `(cd apps/web && npm exec -- playwright install chromium)`, then run `(cd apps/web && npm run test:e2e)` while the demo stack is running.

## Who it is for

- **Investor.** Tracks portfolio value, reviews transactions, and simulates changes before deciding how to allocate assets.
- **Analyst.** Compares authorized portfolios, checks differences against statements, and prepares reports that others can verify.
- **Administrator.** Manages members, permissions, and data sources, and monitors import failures.

## How the application will be used

1. An investor creates a portfolio, chooses its display currency, and records a deposit. They can enter purchases, sales, and fees manually or import a CSV statement.
2. In the preview, they check values, identify duplicate or invalid rows, and confirm the batch. The history shows what was imported, what was rejected, and who made each change.
3. In the dashboard, they track portfolio value, cash, positions, average cost, and results by period. They can inspect allocations by asset, sector, or currency and compare performance with a benchmark. Each value shows its date and any data gaps.
4. At period end, an analyst enters the statement balance and compares it with the portfolio ledger. A BRL 1 difference may reveal a missing fee. The analyst records the correction and can inspect both the original and the latest reconciliation.
5. Before making a decision, the investor simulates a purchase, sale, or exchange-rate change. The screen shows the resulting fees, balance, and concentration. A generated report records the period, prices, assumptions, and data limitations.

## What users can explore

- **Risk and rebalancing.** Review concentration, volatility, correlation, and drawdown from a historical peak. For example, simulate a 10% drop in technology assets alongside a 5% rise in the US dollar.
- **Market revisions.** Compare the report as originally published with a valuation using corrected prices, and identify the source of the difference.
- **Multiple-portfolio views.** Save groups and track their combined value in one currency. If a portfolio appears in two selected groups, count its balance only once.
- **Data quality and access.** Check for stale, missing, or fictional data. Charts will have table alternatives, and import and review flows will support keyboard navigation.

## Proposed improvements based on products in use

| User question | Proposed capability |
|---|---|
| “Did I gain because the stock rose or because the dollar changed?” | Break down portfolio value changes by asset and separate price, currency, fees, income, and deposits. Link each component to its source data. |
| “How would two rebalancing rules have worked for me?” | Compare the same periods and deposits. Show purchasable quantities, fees, remaining cash, maximum drawdown, and time to recover the peak. |
| “How much exposure do I have to the same company through different paths?” | Show direct exposure and indirect holdings through funds. Include the date of each fund composition and the share of the portfolio with no coverage. |
| “Which distributions was I entitled to, and which ones reached my account?” | Compare the payment schedule with the eligible quantity on the record date and identify missing or mismatched payments. |

The first recommended improvement is to **explain returns in the portfolio currency immediately after reconciliation**. It builds on the portfolio the user has just reviewed. Other improvements depend on historical series, fund holdings, or corporate actions with known coverage. The public Portfolio Visualizer tool demonstrates comparisons of policies under the same conditions, and the Sharesight report shows each position's contribution. [Portfolio Visualizer](https://www.portfoliovisualizer.com/backtest-portfolio) · [Sharesight](https://help.sharesight.com/uk/contribution-analysis-report/) · [Research and acceptance criteria](README-TECHNICAL.md#comparative-research)

## First delivery scope

The first demo follows a portfolio from deposit through cash reconciliation, with CSV import, prices, and a positions dashboard. Institution-specific importers, consolidated views, scenarios, and comparative reports are planned for later deliveries. The initial scope covers exchange-traded assets and configured currencies. Other asset classes and corporate actions require their own rules and data sources.

GitHub references, calculation examples, and acceptance criteria for each stage are in the [technical README](README-TECHNICAL.md#github).

