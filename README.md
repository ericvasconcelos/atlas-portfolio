# Atlas Portfolio

**Local demo · fictional data**

Atlas helps investors and analysts answer three questions about a portfolio: what is it worth, why did its value change, and what would happen if a trade were made? The demo uses fictional transactions and market data identified by source and date. All orders are simulated.

[Architecture, technology, and development guide](README-TECHNICAL.md)

## Git conventions

After cloning the repository, install the local Git hooks:

~~~sh
bash scripts/install-git-hooks.sh
~~~

Use short-lived branches named `<type>/<lowercase-kebab-case-description>`, such as `feat/csv-import` and `fix/cash-rounding`, for all contributors and tools. Commit subjects follow `type(scope): description`. A GitHub ruleset blocks creation of `codex/*` refs, and GitHub Actions checks branch names and commit subjects on pushes and pull requests. The installer enables pruning of deleted remote refs. GitHub deletes merged PR branches remotely, and the local hooks remove a topic branch after its upstream is gone and its commits are already integrated into `master`. Branches checked out in any worktree are kept until they are no longer in use. Run `bash scripts/cleanup-merged-branches.sh --dry-run` to review existing candidates, then run it without `--dry-run` to clean them up.

For the retroactive cleanup, fetch deleted upstream refs first, review the candidates, then remove them:

~~~sh
git fetch --prune
bash scripts/cleanup-merged-branches.sh --dry-run
bash scripts/cleanup-merged-branches.sh
~~~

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

Open [Atlas Portfolio](http://localhost:3010). Docker Compose publishes the web app on host port 3010. The web container continues listening on port 3000 inside Docker. Sign in with either local Keycloak account:

- `atlas-investor` / `atlas-investor-demo` belongs to Atlas Investments.
- `copper-analyst` / `copper-analyst-demo` belongs to Copper Peak Research.

The demo supports portfolio creation, deposits, purchases, sales, fee adjustments, CSV preview and confirmation, positions, cash reconciliation, valuation snapshots, one-trade simulations, and reproducible JSON reports from completed simulations. Its fixed fictional prices are dated and versioned. The API reference is at [localhost:8000/docs](http://localhost:8000/docs).

The responsive dashboard includes portfolio navigation, light and dark themes, and localized US English (`en-US`), Brazilian Portuguese (`pt-BR`), and Spanish (`es`) interfaces. It follows the system theme until a user chooses one and supports hiding monetary values throughout the workspace.

Compose waits for PostgreSQL, runs Alembic migrations, then starts the API. Local OIDC is provided by Keycloak; SeaweedFS provides S3-compatible file storage for imports and private report artifacts; Redis, an outbox publisher, and a Celery worker process confirmed imports, simulations, and reports. Demo connection values are in [`.env.example`](.env.example). PostgreSQL data uses the `atlas_db` volume, uploaded files use `atlas_files`, and database ports are not published on the host. Keycloak and the S3 endpoint are bound to localhost.

The checked-in defaults leave new report jobs unenrolled and physical cleanup disabled. Existing jobs with persisted expiry deadlines continue to expire. Deployment environment overrides can change these settings, so inspect them before applying [ADR-0005](docs/adr/0005-report-artifact-retention.md) to an environment. See the [report retention runbook](docs/operations/report-retention.md) for the cleanup controls.

To inspect errors, run `docker compose logs --tail=100`. To stop the services and keep database and file data, run `docker compose down`. To restart them, run `docker compose up -d`.

The first migration preserves the original empty revision and adds the initial domain schema. For the API integration suite, run `docker compose -p atlas-test -f compose.test.yaml build test-api` followed by `docker compose -p atlas-test -f compose.test.yaml run --rm test-api python -m pytest -q`.

### Web development and browser tests

Docker includes Bun. To run web commands on the host, install [Bun](https://bun.com/docs/installation) 1.4.5, the version pinned in [apps/web/package.json](apps/web/package.json). With the seeded demo running, use the following commands from the repository root.

~~~sh
cd apps/web
bun install --frozen-lockfile
bun run contracts:check
bun run build
bun run typecheck
bun --bun run playwright install chromium
bun run test:e2e
~~~

For live reload, stop the Compose web service with `docker compose stop web` from the repository root and run `bun run dev` in `apps/web`. The development server also uses host port 3010. Set `WEB_PORT` in `.env` to publish the Compose web app on another host port. If you change it, update `WEB_ORIGIN` and the Keycloak client's `webOrigins` in `keycloak/atlas-realm.json` to match so sign-in returns to the right address. After editing the OpenAPI contract, run `bun run contracts:generate` in `apps/web` and review the generated diff.

## Who it is for

- **Investor.** Tracks portfolio value, reviews transactions, and simulates changes before deciding how to allocate assets.
- **Analyst.** Compares authorized portfolios, checks differences against statements, and prepares reports that others can verify.
- **Administrator.** Manages members, permissions, and data sources, and monitors import failures.

## How the application will be used

1. An investor creates a portfolio, chooses its display currency, and records a deposit. They can enter purchases, sales, and fees manually or import a CSV statement.
2. In the preview, they check values, identify duplicate or invalid rows, and confirm the batch. The history shows what was imported, what was rejected, and who made each change.
3. In Overview and Activity, they inspect portfolio value, cash, positions, cost, realized sales, price sources, and data quality. The isolated Returns page demonstrates a fictional price and FX bridge; it does not claim actual returns for the selected portfolio.
4. At period end, an analyst enters the statement balance and compares it with the portfolio ledger. A BRL 1 difference may reveal a missing fee. The analyst records the correction and can inspect both the original and the latest reconciliation.
5. Before making a decision, the investor simulates one purchase or sale with an explicit fee input. The screen shows quantity, fee, cash, value, and concentration before and after without changing the ledger. A report generated from that completed simulation records its frozen inputs, price versions, assumptions, and data gaps; it is not a report of actual portfolio performance.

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

Broader return attribution, rebalancing, risk measures, and portfolio comparisons remain future work because they require supported historical inputs and additional accounting rules. The public Portfolio Visualizer tool demonstrates comparisons of policies under the same conditions, and the Sharesight report shows each position's contribution. [Portfolio Visualizer](https://www.portfoliovisualizer.com/backtest-portfolio) · [Sharesight](https://help.sharesight.com/uk/contribution-analysis-report/) · [Research and acceptance criteria](README-TECHNICAL.md#comparative-research)

## First delivery scope

The local demo follows a portfolio from deposit through cash reconciliation, then supports one frozen-input trade simulation and a reproducible report for that simulation. The nine-step UI roadmap is implemented with the limits recorded in [`plans/atlas-ui-roadmap.md`](plans/atlas-ui-roadmap.md). Institution-specific importers, consolidated views, rebalancing, actual portfolio return reports, and comparisons remain future work. The initial scope covers exchange-traded assets and configured currencies. Other asset classes and corporate actions require their own rules and data sources.

GitHub references, calculation examples, and acceptance criteria for each stage are in the [technical README](README-TECHNICAL.md#github).

