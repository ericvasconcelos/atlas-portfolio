# Atlas Portfolio — Technical Documentation

**Runnable first local delivery.** This document records the implemented demo, its rules, remaining limits, and the acceptance criteria for future work.

[Product overview and user journey](README.md)

[Stack](#proposed-stack) · [Architecture](#architecture) · [Workflows](#workflows) · [GitHub references](#github) · [Comparative research](#comparative-research) · [Technical specification](#technical-specification) · [Acceptance scenarios](#acceptance-scenarios) · [Engineering and operations](#engineering)

## Proposed stack

| Layer | Technology | Responsibility |
|---|---|---|
| Frontend | Next.js, React, and TypeScript on Bun | Interface and routes |
| UI | Tailwind CSS and an accessible component library | Visual consistency and accessibility |
| Frontend data | TanStack Query | Caching, updates, and loading |
| Tables and charts | TanStack Table and ECharts or Recharts | Complex tables and visualizations |
| Backend | Python and FastAPI | APIs, rules, and OpenAPI documentation |
| Persistence | PostgreSQL and SQLAlchemy | Domain data and history |
| Migrations | Alembic | Database evolution |
| Processing | Celery and Redis | Imports, calculations, and asynchronous reports |
| Calculations | Pandas and NumPy | Time series and indicators |
| Files | S3-compatible storage | CSV files and reports |
| Identity | OIDC provider such as Keycloak | Login; permissions enforced by the API |
| Infrastructure | Docker, AWS ECS, RDS, S3, and ElastiCache | Runtime and managed services |
| Observability | OpenTelemetry, Prometheus, and Grafana | Logs, metrics, and traces |
| CI/CD | GitHub Actions | Checks, builds, and releases |

Docker Compose can start the local environment. Terraform may describe AWS infrastructure at a later stage.

### Current local delivery

Bun installs and runs the web application, OpenAPI generator, TypeScript compiler, and Playwright suite. CI reads the Bun version from `apps/web/package.json`. Keep the Docker image tag in sync and commit `apps/web/bun.lock` with dependency changes. See [ADR-0006](docs/adr/0006-bun-web-runtime.md) and the [web development commands](README.md#web-development-and-browser-tests).

The runnable first delivery includes local OIDC sign-in, server-side sessions, organization-scoped portfolios, an immutable decimal ledger, deposits and trades, idempotency, audit and outbox records, CSV review and resumable processing, fictional BRL prices, positions, and cash reconciliation. OpenAPI is checked in at `packages/contracts/openapi.yaml`; generated TypeScript types are checked against that contract.

Local object storage uses SeaweedFS through its S3-compatible API. The first demo supports assets priced in the portfolio currency, an isolated fictional return example, one-trade simulations, and reproducible JSON reports of those simulations. It does not calculate actual portfolio returns, convert ledger cash across currencies, or provide tax calculations, corporate actions, or benchmarks. Fixed fixture prices are examples and are not investment data. Local Keycloak identities and passwords are for development only.

The initial domain schema is Alembic revision `0002_delivery_schema`, following the original empty `0001_initial` revision. Revision `0003_versioned_valuations` adds immutable valuation inputs and snapshots; `0004_analytics_jobs` adds persisted asynchronous simulation and report jobs; `0005_report_retention` adds report artifact expiry metadata. The current local schema head is `0005_report_retention`. Future schema changes must add forward migrations; do not edit an applied revision.

### Data sources

To start with interest rates, an adapter can query the Central Bank's daily Selic series. For asset prices, choose a source with suitable coverage, frequency, and usage rights. The adapter translates each source format into the market model. [BCB, Selic series and API limits](https://dadosabertos.bcb.gov.br/dataset/11-taxa-de-juros---selic)

## Architecture

A **modular monolith** and an asynchronous worker separate domains without distributing the system prematurely.

~~~mermaid
flowchart LR
    U[User] --> WEB[Next.js / React]
    WEB --> API[FastAPI API]
    WEB --> AUTH[OIDC Identity]
    API --> AUTH
    API --> DB[(PostgreSQL)]
    API --> CACHE[(Redis)]
    DB --> P[Outbox publisher]
    P --> Q[Celery queue in Redis]
    Q --> W[Python worker]
    W --> DB
    W --> S3[Files / S3]
    W --> EXT[External sources]
    API --> OBS[Logs, metrics, and traces]
    W --> OBS
~~~

Modules: identity and access; portfolios; market data; analytics; reports; audit. Within each module, separate business rules, use cases, and adapters for the database and external services. Position calculations should not depend directly on FastAPI or the price provider.

## Workflows

1. **Data refresh:** a scheduler creates a task; a worker retrieves, validates, and normalizes data; the database stores valid records; the dashboard shows the result. The task tolerates retries and temporary failures.
2. **Trade entry:** the API authenticates and authorizes, validates the rules, writes in a transaction, and requests recalculation. An idempotency key prevents duplicate entries on repeated requests.
3. **Report:** the API accepts a request and returns an identifier; a worker generates the file; the interface tracks progress and offers an authorized download.
4. **Delivery:** changes go through static analysis, tests, and image builds in GitHub Actions; approved versions may be deployed to a demo environment.

## Portfolio evidence

Document precision and reproducible calculation examples, financial rules, missing data, failure handling, SQL queries, authorization, and architecture decisions. Include tests with known values and demonstrate how incomplete data affects indicators.

## Suggested deliverables

1. Working portfolios, transactions, imports, and dashboard.
2. Risk, simulation, audit, observability, and deployment.
3. An English presentation in the main README, demo video, reproducible local environment, diagram, data model, decision records, relevant tests, pipeline, and known limitations.

<a id="github"></a>

## GitHub reference projects

Three projects address distinct parts of the portfolio journey. The decisions below are proposals for Atlas. The first fits the initial demo; the others depend on stable imports and position valuations.

### 1. Reconciliation against the institution's reported balance

Beancount represents a statement of an expected balance for an account, date, and currency, including a tolerance and a calculated difference. This provides a check outside the ledger. If a CSV omits a fee, both the ledger and a projection derived from it may agree on the same wrong balance. [Beancount · Balance definition](https://github.com/beancount/beancount/blob/master/beancount/core/data.py)

**Atlas application.** On the closing screen, the analyst enters the statement's cash balance, currency, cutoff date, and whether the balance is opening or closing. The API records the statement reference, decimal tolerance, and ledger version used. The result shows the expected and actual balances and the signed difference, calculated as actual minus expected. Show the period's entries and allow an audited correction to be linked to the discrepancy. Closing records the reconciliation only. A later amendment creates a new run and preserves the previous one.

**First-delivery acceptance.** For a statement with BRL 145 and a ledger with BRL 146, a BRL 0.01 tolerance must produce a +BRL 1 discrepancy. After recording the missing fee and reconciling again, the difference becomes zero, and both reconciliations remain available.

### 2. Institution importers with reference samples

Portfolio Performance maintains extractors for bank and brokerage statements. Its guide shows how to preserve the input text structure, remove personal data, and use the file as a test case. [Portfolio Performance · importer guide](https://github.com/portfolio-performance/portfolio/blob/master/CONTRIBUTING.md#pdf-importers)

**Atlas application.** Apply the technique to CSV first. Each Python adapter declares the institution, layout version, recognized headers, and decimal convention. It produces the same normalized rows that feed the manual preview. Store the detected layout and a synthetic sample with expected output for each supported format alongside the batch. If two layouts match, ask the user to choose one in the preview. If a file changes, preserve its origin and identify the column that needs mapping.

**Acceptance after the basic importer.** Two synthetic statements describe the same purchase, one with a separate fee and the other with a net total. In independent runs, both produce the same final cost with the fee counted once. An unknown header blocks confirmation before the first ledger write.

### 3. Saved views of multiple portfolios

Wealthfolio's portfolio design groups accounts and derives the members' valuation in a base currency. It also explains how overlapping groups and member selection affect history. [Wealthfolio · portfolio views design](https://github.com/wealthfolio/wealthfolio/blob/main/docs/features/allocations/portfolio-views-design.md)

**Atlas application.** An analyst can save a view such as “portfolios to monitor.” The group stores portfolio IDs and a display currency. The query consolidates distinct portfolios the user can access, converts each position at the same market cutoff, and reports FX coverage. The first version uses the current composition for the whole period and states this in the chart. Each report freezes the effective composition. A revoked permission requires new authorization to open an existing consolidated report.

**Acceptance after the individual dashboard.** Selecting two groups that share a portfolio counts that portfolio once. At the same close, BRL 100 and USD 20 at BRL 5 per dollar total BRL 200. Without that exchange rate, the consolidated view reports partial coverage and identifies the missing currency.

<a id="comparative-research"></a>

## Comparative research and the Atlas roadmap

Research dated December 4, 2026. The specification already covers the transaction ledger, reconciliation, portfolio groups, and point-in-time scenarios. The next problem is to explain observed performance and compare hypothetical decisions under the same conditions. The review covered four projects with specialized components and four products that present these results to investors.

### What the references solve

| Reference | Observed behavior | Decision for Atlas |
|---|---|---|
| QuantConnect LEAN | The engine represents an order fill as an event with executed quantity and price. Product documentation describes models for the difference between expected and executed prices. [Fill model code](https://github.com/QuantConnect/Lean/blob/master/Common/Orders/Fills/FillModel.cs) · [Slippage model](https://www.quantconnect.com/docs/v2/writing-algorithms/reality-modeling/slippage/key-concepts) | Separate the decision, proposed order, and hypothetical execution. Start with daily prices and an explicit execution-cost assumption. |
| Microsoft Qlib | The analysis report compares strategy returns with a benchmark and calculates excess returns with and without costs. [Report implementation](https://github.com/microsoft/qlib/blob/main/qlib/workflow/record_temp.py) | Store gross and net results in the same experiment. Publish the cost model with the result so it can be reproduced. |
| PyPortfolioOpt | The discrete allocation module converts weights into whole units and calculates residual cash. [Discrete allocator](https://github.com/PyPortfolio/PyPortfolioOpt/blob/main/pypfopt/discrete_allocation.py) | Generate an actionable plan with lot sizes, available cash, and fees. Show the remaining deviation from the target after rounding quantities. |
| QuantStats | The report orders drawdown episodes and shows their start, recovery, depth, and duration. [Report generation](https://github.com/ranaroussi/quantstats/blob/main/quantstats/reports.py) | Make the drawdown indicator navigable by episode and show when a drawdown remains open at the end of the sample. |
| Sharesight | The contribution report ties portfolio performance to each position and separates capital gains, dividends, and currency effects. Evidence comes from the product documentation. [Contribution Analysis Report](https://help.sharesight.com/uk/contribution-analysis-report/) | Start from a value that reconciles with the ledger and let users inspect price, currency, fees, and income. The demo formula is defined below. |
| Morningstar | The Stock Intersection report breaks down a stock exposure into direct positions and funds that also hold it. It shows the date of the composition used. [Stock Intersection report](https://admainnew.morningstar.com/WebHelp/PAS/PAS_Reports/Analytical_Reports/Stock_Intersection_Report.htm) | Show indirect concentration with the coverage and date of each composition, including when part of the portfolio is unknown. |
| Portfolio Visualizer | The public form exposes initial capital, deposits or withdrawals, frequency, benchmark, weights, and rebalancing bands. [Backtest tool](https://www.portfoliovisualizer.com/backtest-portfolio) | Compare holding the portfolio, rebalancing on fixed dates, and rebalancing by weight deviation using the same data and deposit path. |
| Status Invest | The Brazilian public schedule distinguishes asset, amount, type, record date, and payment date, and supports filtering by asset and period. [Public distribution schedule](https://statusinvest.com.br/acoes/proventos) | Show what the portfolio was entitled to receive and what reached cash. The screen is a product reference. The operational data source must allow the intended use and redistribution. |

### 1. Return attribution by asset and currency

**Analyst question.** “My asset rose in US dollars. How much of my BRL return came from the stock and how much from the exchange rate?” At close, show a bridge between opening and closing portfolio value. Deposits and withdrawals have their own line. Economic return includes price, currency, fees, and income where the asset class supports them. Link each component to transactions, prices, and the calculation convention.

**Initial calculation.** For a constant quantity, use a sequential attribution in the base currency. The price effect is quantity × price change × opening exchange rate. The FX effect is quantity × closing price × FX change. The second component receives the interaction term. For periods with trades, split into intervals with constant quantities, use actual cash movements, and count fees once. Show additive monetary values. Percentages across different days require a compounding method defined in the report.

**Acceptance.** A stock rises from USD 100 to USD 110, and the dollar rises from BRL 5.00 to BRL 5.20. Value moves from BRL 500 to BRL 572. The screen must explain BRL 50 from price and BRL 22 from currency. With BRL 2 in fees debited from cash, net portfolio gain is BRL 70. A new BRL 100 deposit increases portfolio value while leaving the gain at BRL 70. If an FX leg is missing, identify the unattributed value and withhold a definitive total.

### 2. Rebalancing plan and historical replay

**Flow.** The investor chooses target weights, available deposit, frequency or band, and cost policy. The planner returns hypothetical buys and sells, residual cash, and resulting weights. Replay applies the same policy across a sequence of dates. In Next.js, overlay the results on a buy-and-hold alternative and show each trade, fee, and drawdown episode in a table.

**Technical contract.** A Python job receives the portfolio and knowledge cutoff, price and FX versions, calendar, lot policy, costs, and benchmark. The experiment key covers all these inputs. The worker stores runs and balances in simulation tables isolated from the ledger. A decision based on the close of day D can execute only at the next eligible price after that close. Start with a synthetic daily series, no short selling, configurable adverse slippage, and a per-order fee. Record calendar inconsistencies, delisted instruments, and corporate actions without coverage. Limit each comparison to the universe and period supported by the data source.

**Acceptance.** With BRL 100, a 60/40 target, prices of BRL 30 and BRL 40, unit lots, and no fees, buying 2 and 1 units reaches the target. With a BRL 1 fee per order, the same basket would cost BRL 102 and must be rejected. The proposed plan must reconcile with cash and show the remaining deviation. In a flow-adjusted portfolio-value series of 100, 120, 90, and 108, show a maximum drawdown of 25% that remains open. If the last point reaches 120, mark the first recovery date. A new run with the same manifest must reproduce the trades and results.

### 3. Indirect company concentration

**Brazilian source.** The CVM publishes portfolio compositions by reporting period and accepts resubmissions. During the confidentiality period, some holdings appear only in aggregate. For the pilot, select one reporting period and one fund, store the original file and the date it was observed, and show the portion with individually available composition. If the CVM resubmits a period, preserve both files. A replay before the new collection continues to reference the earlier version. For historical files obtained later without a public revision history, label the result as reconstructed from the version retrieved. [CVM portfolio composition and update policy](https://dados.cvm.gov.br/dataset/fi-doc-cda)

**Model.** A fund position references a versioned composition snapshot containing the fund, component, weight, reference date, publication date, and source. Start with one level of look-through and stable instrument and issuer IDs. For each path, multiply the portfolio's weight in the fund by the component's weight in the fund. Sum paths to the same issuer while preserving source detail. Holdings without coverage appear on an identifiable line. The denominator remains total portfolio value.

**Acceptance.** In a portfolio with 20% in stock X, 50% in fund F, and 30% in fund G, where F invests 40% in X and G invests 10% in X, exposure to X must show 20% direct + 20% through F + 3% through G = 43%. If G's composition is missing, show at least 40% identified in X and 30% of the portfolio without look-through. Freeze the available composition at the report cutoff. Release real data only after checking licensing, frequency, and coverage.

### 4. Entitlement schedule and distribution reconciliation

**Model.** Separate versioned announcements, eligible quantity on the record date, economic entitlement, and receipt entries. Store currency, amount per unit, and dates using the source's convention. Start with synthetic cash dividends. The screen distinguishes expected, received, mismatched, and cancelled payments. If the portfolio recognizes a receivable, payment transfers that amount to cash. Use compatible price and event conventions to avoid counting income twice.

**Acceptance.** With 12 eligible units and BRL 0.50 per unit, entitlement totals BRL 6. A later purchase of five units does not change that entitlement. Reimporting the payment creates one credit. If the statement shows BRL 5.80, show a BRL 0.20 difference for review. Record withholding or an adjustment only when supported by the source.

### Proposed sequence and implementation cost

| Order | Increment | Dependency and exit criteria |
|---|---|---|
| 1 · after initial reconciliation | Return attribution | Reuses the ledger, FX, and snapshots. Release when the BRL 70 example reconciles across API, report, and dashboard. |
| 2 · after individual scenarios | Discrete plan, then replay | Start with budget and lots. Add the historical job when every trade is reproducible and suitable data exists. Measure time and memory by portfolio × dates × policies. |
| 3 · data-dependent | Indirect concentration | Licensed, dated composition data is the main cost. First demonstrate two fictional funds, including lost coverage. |
| 4 · event-dependent | Receivables | Requires historical positions and an accounting policy. Promote to the dashboard after reconciling announcements, entitlements, and credits, including corrections. |

**Recommended demo.** Open a BRL portfolio with a foreign stock, explain the return in BRL, inspect both exchange rates, simulate a rebalance, and verify that the original portfolio keeps its ledger entries. This sequence connects the interface, financial domain, and asynchronous processing in one journey.


<a id="technical-specification"></a>

## Technical specification

> Planning for discussion: rules and goals are proposals, not implemented behavior. Market data and results are illustrative; orders are not sent to brokers.

### 1. Scope and user journeys

Atlas is a demo SaaS for portfolio analysis and order simulation. An organization can contain users and portfolios. Investors record transactions and track positions; authorized analysts compare portfolios and generate scenarios; administrators manage members and data sources. Portfolio-level authorization is additional to the organization role. The first version covers exchange-traded assets and configured currencies; fixed income, derivatives, taxation, dividends, and complex corporate actions require specific rules and sources before they can be described as supported.

Primary journey: create a portfolio → import transactions → validate and correct errors → confirm a batch → calculate positions → review a dashboard with price sources and timestamps → simulate an order → generate a reproducible report. The dashboard must never present incomplete values as definitive portfolio value.

### 2. Contexts and invariants

| Context | Responsibility | Main invariants |
|---|---|---|
| Identity | Organizations, members, and permissions | An action requires an active user, membership, and permission on the resource. |
| Market | Instruments, sources, prices, and FX | An observation has a source, timestamp, currency, quality, and version; it is never silently overwritten. |
| Portfolios | Accounts, deposits, transactions, and positions | Quantity is nonnegative in the first version; currency is explicit; accepted transactions are immutable. |
| Analytics | Projections, returns, and risk | Each result identifies its calculation version, data, and assumptions. |
| Simulations | Fictional orders and scenarios | A simulation does not change a portfolio; a rejection states the rule and data used. |
| Reports | Exports and snapshots | A document belongs to an organization and preserves parameters and versions. |

### 3. Logical data model

Portfolios, entries, grants, and reports carry `organization_id` in their relationships. Instruments and public series belong to a market catalog shared read-only with clients. Mark private data from licensed sources with the license scope before making it available. IDs use UUIDs and timestamps use UTC. Each trading date preserves the market timezone.

| Entity | Relevant fields and constraints |
|---|---|
| Organization, Membership | `organization_id`, `user_id`, role, and state; unique membership per user and organization. |
| Portfolio, PortfolioGrant | Name, ISO base currency, owner, state, and version; explicit per-portfolio grants. |
| Instrument | Internal identifier, symbol, market, currency, type, validity period, and versioned external identifiers; a symbol alone is not a stable identity. |
| LedgerEntry | Portfolio, type, effective date, `NUMERIC` quantity and amount, currency, fees, optional instrument, source, and reversal reference; accepted entries are immutable. |
| ImportBatch, ImportRow | File hash, mapping, state, counts, original row, sanitized errors, external key, and link to the accepted transaction. |
| PriceObservation, FxObservation | Instrument or currency pair, reference timestamp, value, source, retrieval time, version, quality, and raw-data reference; indexes by asset/date/source. |
| PositionSnapshot, ValuationRun | Position, cost and value by date, formula version, price/FX, and completeness state; rebuildable projections. |
| Simulation, Report | Parameters, portfolio version, market data, state, results, author, timestamps, and file expiration. |
| OutboxEvent, ProcessedEvent, AuditEvent | Transactional event, consumer deduplication, and action trail with defined retention. |

Define precision by instrument class and currency in a configuration table; use Python `Decimal` and PostgreSQL `NUMERIC` with explicit limits. Calculate internally at sufficient precision and round according to documented rules for presentation and accounting points. JSON transmits decimals as strings.

### 4. Proposed financial rules

- **Purchases:** total cost = quantity × price + eligible fees; weighted average cost = (previous cost + purchase cost) / quantity after purchase. **Sales:** cost removed = quantity sold × previous average cost; realized result = net proceeds − cost removed. Available quantity cannot become negative. Transactions on the same date need deterministic ordering: effective timestamp and stable sequence.
- Examples use average cost for demonstration; they do not assume Brazilian tax rules. Trading currency, cash currency, and base currency are explicit. FX rates identify pair direction, timestamp, and source; unavailable conversion blocks consolidated calculations or marks them incomplete.
- **Synthetic analytics v1:** market observations are append-only revisions. A valuation separates `valuation_at` from `knowledge_cutoff`; `created_at` is Atlas's observed-knowledge timestamp, not the provider's original publication time. The demo calendar uses weekdays with no holiday table and a fixed 21:00 UTC reference time. Prices and FX remain fresh through two elapsed synthetic business days; weekends are skipped. The live dashboard checks quote freshness against current UTC, labels stale observations, preserves their row-level quote values, and withholds the position and portfolio totals. Its optional `ATLAS_DASHBOARD_AS_OF` timezone-aware override is for deterministic demo verification. FX is quote-currency units per one base-currency unit (USD/BRL `5.00` means BRL 5 per USD). A stale price or missing required FX remains explicit by instrument; known native values remain visible, while the base-currency total is unavailable. Each immutable valuation manifest records the portfolio revision, eligible ledger-entry IDs, observation IDs and versions, calculation version, and coverage. See [ADR-0001](docs/adr/0001-versioned-valuation-manifests.md).
- **Synthetic attribution v1:** for a constant quantity, price effect = `q × (P1 − P0) × FX0`; FX effect = `q × P1 × (FX1 − FX0)`, assigning the price/FX interaction to FX. Subtract explicit fees and add income only when its source is supported. External deposits and withdrawals change portfolio value but are excluded from investment gain; the current demo does not calculate time-weighted or money-weighted return. The isolated USD stock fixture assumes zero income explicitly and is not a valuation of the selected BRL portfolio. Missing essential FX withholds the definitive gain. Monetary components round to cents and any additive rounding residual is assigned to FX so the bridge matches the rounded opening and closing position values. See [ADR-0003](docs/adr/0003-constant-quantity-return-attribution.md).
- **Synthetic simulation v1:** one hypothetical purchase or sale uses a portfolio-locked valuation revision and an eligible same-currency price frozen by reference time and knowledge cutoff. The worker applies Decimal calculations, explicit fees only, and instrument quantity precision. Its versioned manifest contains cash, positions, sources, price versions, and rule version. Accepted, rejected, and incomplete outcomes do not alter the portfolio revision, ledger, or cash. Repeating a completed job reuses its exact manifest and compares the result. See [ADR-0002](docs/adr/0002-attempt-gated-analytics-jobs.md).
- **Synthetic scenario report v1:** a completed simulation can produce one deterministic JSON report. Its manifest embeds the complete simulation inputs and result, portfolio revision, valuation instant, knowledge cutoff, versioned sources, calculation versions, assumptions, and data gaps. Reports describe hypothetical scenarios, not actual portfolio performance. Artifacts use attempt-specific private object keys, are published only by the current job attempt, and are downloaded through an authorized API route after checksum verification. The checked-in [ADR-0005](docs/adr/0005-report-artifact-retention.md) defaults leave new jobs unenrolled; existing per-job expiry deadlines continue to apply, while physical cleanup remains disabled by default. Deployment overrides must be inspected before applying the policy. See [ADR-0004](docs/adr/0004-simulation-scenario-reports.md) and the [operations runbook](docs/operations/report-retention.md).
- Cash balance is derived from deposits, withdrawals, and settlements. The first version rejects negative cash and transactions that depend on unavailable data; transfers, short selling, and leverage are out of scope until their rules are defined.
- Accepted transactions are not edited or deleted: corrections require reversal entries that reference the original and a new entry, both audited. The transaction locks the portfolio before validating position and cash shared across instruments. It updates authoritative balances, entries, portfolio revision, idempotency, and outbox in the same commit. For retroactive corrections, revalidate the balance path against the expected version. Rebuilding projections must produce the same result for the same entry order and rule version.
- Market value = quantity × latest eligible price, accompanied by timestamp and validity rule. Unrealized result = market value − recorded cost, in a compatible currency. Returns and risk require a consistent historical series, calendar, flow treatment, and explicit methodology. Use time-weighted return when data is sufficient; do not confuse it with money-weighted return. Define benchmark, window, and annualization before calculating volatility and drawdown; report “insufficient data” instead of filling gaps with zero.
- Dividends, splits, and other corporate actions require versioned sources and tested rules before historical results are presented as complete. Until then, show limitations by instrument and period.

### 5. Pipelines and failures

**CSV import:** protected upload → size and format validation → file hash and batch record → parser with explicit encoding and headers → row-by-row validation → preview with errors → user confirmation → idempotent application in small batches → accepted/rejected summary. A duplicate external key with a different payload is a conflict; an identical duplicate is ignored and flagged. Define whether a batch is atomic: this proposal makes each row transactional and reports partial success. Reprocessing does not duplicate effects.

**Prices:** an adapter retrieves data with timeout, rate limit, and backoff; storage retains raw responses under the source license and retention policy; normalization validates currency, positive values, timestamps, and duplicates. Invalid observations go to quarantine. Reconcile counts, gaps, and freshness by source; an interruption keeps the last price marked stale and suspends metrics that depend on freshness. Do not silently mix sources.

**Calculation and report:** the transactional outbox schedules portfolio-scoped analytical jobs. A worker claims a persisted attempt lease, calculates only from the frozen manifest, and publishes only while its attempt ID remains current. Failed jobs may retry with a rotated attempt ID and the original manifest. Scenario report artifacts are private, attempt-specific JSON objects; only an artifact with the manifest's checksum and a completed current attempt can be downloaded.

### 6. Initial API and UX

| Method and route | Result and rule |
|---|---|
| `POST /api/v1/portfolios` | Creates an authorized, idempotent portfolio; returns 201. |
| `GET /api/v1/portfolios/{id}` | Metadata, permissions, and version; 404 according to the isolation policy. |
| `POST /api/v1/portfolios/{id}/entries` | Validates invariants and concurrency; 201 or 409; requires idempotency. |
| `POST /api/v1/imports` and `POST /api/v1/imports/{id}/confirm` | Creates an asynchronous preview and confirms a batch; confirmation requires the preview identity, source hash, and portfolio base revision. Each stage has a queryable state. |
| `GET /api/v1/portfolios/{id}/positions` | Position, reference date, source, and completeness; stable pagination. |
| `POST /api/v1/portfolios/{id}/simulations`, `GET /api/v1/portfolios/{id}/simulations/{job}` | Submits and reads one frozen-input hypothetical trade; submission returns 202 and never mutates the ledger. |
| `POST /api/v1/portfolios/{id}/reports`, `GET /api/v1/portfolios/{id}/reports/{report}`, `GET .../download` | Creates a reproducible report from a completed simulation and returns authorized status or a checksum-verified JSON download. |

OpenAPI will define fields, types, examples, status codes, and limits before implementation. Design the dashboard, transaction table, import preview, comparator, and quality panel with loading, missing-data, permission, and version states. Charts must have a text summary and accessible table.

### 7. Quality and operations

Reference cases: partial purchases, partial sale, concurrent attempt to sell more than the balance, fees, reversal correction, duplicate and conflicting imports, missing FX, stale price, and position reconstruction. Compare calculations with independent examples and preserve fixtures. Validate cross-organization authorization, restore, and ingestion failure; measure batches at defined sizes, read p95, and recalculation duration, without claiming scale before measuring.

Observability includes freshness by source, rejected price count, projection delay, reconciliation discrepancies, queue status, and failures. Alerts must not contain sensitive identifiers as labels. Security, contracts, RPO/RTO, deployment, and process are covered in the [engineering guide](#engineering).

### 8. Stages and open decisions

1. Foundation: requirements, model, identity, contracts, and local environment; isolation and audit scenarios.
2. Minimum product: portfolio, ledger, CSV, prices, and dashboard with explicit formulas and limitations.
3. Evolution: scenarios, reports, observability, load, failures, and reproducible deployment.
4. Only after quality is demonstrated: corporate actions, other asset classes, advanced risk models, and service separation based on measurements.

Before implementing the first calculation, finalize markets, calendar, precision, adjusted-data handling, and price provider. Before deployment, record retention, budget, and reference volume. The daily Selic series can exercise the indicator adapter. [BCB, series 11](https://dadosabertos.bcb.gov.br/dataset/11-taxa-de-juros---selic)

Reference numeric cases, concurrency, and price revisions are in the [Atlas review](#acceptance-scenarios).

<a id="acceptance-scenarios"></a>

## Risks and acceptance scenarios

Document review dated December 4, 2026. The scenarios below guide decisions before implementation. The [specification](#technical-specification) defines business contracts, and the [engineering guide](#engineering) contains stack checks.

### Before the first import

| Priority and risk | Proposed decision | Acceptance scenario |
|---|---|---|
| Critical · purchases in different instruments spend the same cash | In the first version, every ledger mutation locks the existing portfolio row. Within the transaction, reread authoritative cash and quantity, validate, and update the command balance, entries, version, and outbox. Keep price retrieval and network calls outside the lock. A stale analytical projection may serve the dashboard, but purchase validation must use the confirmed balance. Measure per-portfolio wait time before reducing lock granularity. [PostgreSQL locks](https://www.postgresql.org/docs/current/explicit-locking.html) | Cash is BRL 100; attempt two simultaneous purchases of BRL 80 in different assets with no fees. Exactly one succeeds and the other receives a balance conflict. Final cash is BRL 20 with one accepted trade event. |
| High · a retroactive correction makes an intermediate sale invalid | Separate effective date, ledger sequence, and recorded timestamp. Evaluate the affected history in effective order and revalidate the current version before publishing the correction. If position or cash is negative at any point, return the first incompatible transaction for review. Publish recalculated projections as a new version. | Buy 10 units, then sell 8. Correcting the purchase to 5 must identify the incompatible sale and preserve the published history. A correction to 9 must leave 1 unit. |
| High · a CSV preview becomes stale between review and confirmation | Bind confirmation to the source hash, mapping version, and portfolio base version. External changes before confirmation require a new preview. During execution, process portfolio rows in stable economic order, persist each row result, and revalidate each balance. | Stop after row 2 of a 3-row batch, resume, and verify the original three decisions. Two valid purchases with identical economic fields and distinct external IDs remain distinct. Without a stable ID across files, flag a suspected duplicate for review. |
| High · a corrected price after close changes the original report | Add a bitemporal query with market reference date and system knowledge cutoff. Record local availability time in UTC. Initial historical collection proves knowledge from the collection time onward. The report preserves the manifest of revisions used. Support “as published” and “with current revisions” query modes. [Knowledge periods in FRED/ALFRED](https://fred.stlouisfed.org/docs/api/fred/realtime_period.html) | Monday's price is collected at BRL 10 and revised to BRL 12 on Wednesday. A report issued Tuesday remains at BRL 10. A revaluation issued Wednesday shows BRL 12 and explains the difference. |
| Medium · initial history load stalls at the public source | Record series code, unit, calendar, and limits in the adapter. For daily SGS series such as Selic 11, send dates and split history into windows shorter than ten years. Advance the checkpoint only after persisting a valid window. Retry transient failures and fix filters when the source rejects the period. [BCB, series 11](https://dadosabertos.bcb.gov.br/dataset/11-taxa-de-juros---selic) | Request 12 years with fixed dates and interrupt the second window. On resume, compare dates and values with the original batches and check window boundaries. The daily rate must preserve its unit during calculation. |

### Calculations a reviewer can verify

**Ledger and reconciliation.** In a BRL portfolio with BRL 200, buying 10 units at BRL 10 with a BRL 2 fee produces BRL 98 cash, BRL 102 cost, and BRL 10.20 average cost. Selling 4 at BRL 12 with a BRL 1 fee produces BRL 47 net proceeds and BRL 6.20 realized gain. Six units remain with BRL 61.20 cost and BRL 145 cash. At BRL 12, portfolio value is BRL 217. The total BRL 17 gain reconciles to BRL 6.20 realized and BRL 10.80 unrealized. Use this example as an independent oracle for the API, CSV, and dashboard.

**Return with an external flow.** Starting portfolio value is BRL 100, it rises to BRL 110, receives a BRL 90 deposit, and closes at BRL 210. Subperiod returns are 10% and 5%. The linked return is 15.5%, calculated by multiplying the growth factors. This method requires valuations immediately before and after the flow. A zero opening balance or missing market data must yield an unavailable indicator with a reason. Record the benchmark currency and calendar before comparing it with the portfolio. [GIPS Handbook linking methodology](https://www.gipsstandards.org/standards/gips-standards-for-firms/gips-standards-handbook-for-firms/)

**Simulations and risk.** Freeze positions, cutoff time, and FX pairs when a scenario starts. For a USD 100 asset at BRL 5 per dollar, a 10% price decline and 5% dollar rise result in BRL 472.50, a 5.5% loss. Apply the factors multiplicatively. For historical risk, align valid dates in both series, state the frequency and observation count, and calculate drawdown from the flow-adjusted portfolio-value series. Provide the same series and unit in a navigable table alongside the chart. Approve the scenario only if the real ledger preserves its prior version.

### New portfolio improvements

1. **Revision comparator.** Start with a fictional portfolio and one revised price. Show the valuation as originally published beside the revised valuation, attributing the difference to the revised data point. This reuses product history and demonstrates how the system responds to a real correction.
2. **State-machine tests with Hypothesis.** Generate short sequences of deposits, purchases, sales, reversals, and resubmissions. Compare the system balance with an independent reference ledger after each step, including rejections. Preserve the smallest action sequence that reproduces a failure as a regression case. [Hypothesis Stateful Testing](https://hypothesis.readthedocs.io/en/latest/stateful.html)
3. **Offline demo mode.** Distribute a synthetic sample and fixed reference clock for the import and comparison journey. Identify the source in the interface. Before integrating a commercial provider, verify the permitted distribution, attribution, and retention for every field used in the demo.

The first delivery can be considered complete when the import journey reproduces the reconciliation above and survives the cash contention case. The second adds revisable history and scenarios. Before publication, use two users from different organizations, restore the database and objects in an isolated environment, and retrieve an original report from the IDs and values in its manifest. Publish latency and scale goals only after measuring the chosen environment.


<a id="engineering"></a>

## Engineering and operations

<details>
<summary>Engineering requirements and acceptance criteria</summary>

The goals below are **proposals for validation**, not results already achieved. Measurements must record environment, volume, concurrency, tools, and version; adjust the numbers after establishing a realistic baseline.

### Security and privacy

- Model threats for each flow and maintain a risk and decision register. Use OWASP ASVS and OWASP Top 10 as references for requirements and review.
- OIDC authentication with provider-side MFA, time-limited sessions, and HttpOnly, Secure, and SameSite cookies where applicable. Validate token issuer, audience, and expiration. Apply CSRF protection when using cookie authentication.
- Authorize every action and resource on the server by organization and role, following least privilege; test cross-organization access and revocation. The frontend is not a security boundary.
- TLS, encryption at rest, secret management and rotation in a dedicated service, minimal IAM, private networks for databases and queues, protected backups, and retention and deletion policies. Do not log secrets or sensitive content.
- Validate inputs and outputs, parameterize SQL queries, define CSP and security headers, and limit request size, rate, and concurrency. Configure restricted CORS and edge protection rules for the environment.
- In CI: analyze code, dependencies, secrets, and images; generate a software bill of materials (SBOM), pin versions, and address vulnerabilities by severity. Review and automatically analyze infrastructure.
- **Acceptance:** a tested authorization matrix, documented threat model and fixes, security tests for critical flows, secret recovery, and demonstrable scans. Record exceptions and owners.

### Performance and capacity

- Define representative workloads before optimizing: volume, request distribution, concurrency, response size, and data profile. Measure p50/p95/p99 latency, errors, throughput, saturation, and resource consumption with traces and profiles.
- Initial reference targets in a sized and documented demo environment: p95 under 300 ms for common API reads without external calls and p95 under 500 ms for common writes. Reports and heavy processing have separate goals and are asynchronous. Do not include external-service time in these targets without separate measurements.
- Use indexes based on real query plans, cursor pagination for large lists, projections, request limits, connection pools, and caches with explicit keys, TTLs, and invalidation. Address N+1 queries, contention, and blocking tasks; move CPU-heavy work to workers.
- Frontend: initial budget for main pages of LCP ≤ 2.5 s, INP ≤ 200 ms, and CLS ≤ 0.1 at the 75th percentile of measured visits; also run lab measurements with a defined device and network. Use on-demand loading, reduce JavaScript and rerenders, optimize images, and virtualize large tables when needed while preserving accessibility.
- **Acceptance:** publish load and browser scenarios, commands, results, identified bottlenecks, and before/after comparisons; do not present goals as results.

### Accessibility

- Target WCAG 2.2 AA: semantic HTML, full keyboard navigation, visible and predictable focus, accessible names, field-associated error messages, contrast, zoom, and respect for reduced motion.
- Provide text alternatives and accessible tables for charts; check complex components, filters, dialogs, notifications, and loading states with screen readers. Do not rely on color alone.
- **Acceptance:** automated axe checks and manual keyboard and screen-reader tests on main journeys; document browser, assistive technology, results, and open issues.
- **Current demo coverage:** Playwright runs axe WCAG 2.2 A/AA checks on the signed-out screen, workspace, and CSV preview, checks the skip link and workspace tab order, and verifies reflow at 320 CSS pixels.
- **Manual Chrome zoom check:** On the authenticated demo dashboard, the page had no global horizontal overflow at 200% or 500% zoom. At 500% (384 CSS pixels wide), the positions table remained internally scrollable.
- **Screen readers:** The Chrome accessibility tree and keyboard focus were manually reviewed on the Portuguese activity route; VoiceOver was not evaluated. Automated checks and browser zoom review do not establish WCAG conformance.

### Architecture, scale, and resilience

- Use DDD to define domain boundaries and hexagonal architecture to isolate rules, persistence, and external services. Start with a modular monolith, explicit contracts, and verifiable dependencies; extract services only when load, autonomy, or isolation justifies the cost.
- Keep APIs and workers stateless, with no persistent local state, and scale them independently; bound queues and use backpressure, timeouts, retries with backoff and jitter, idempotency, and a dead-letter queue. Monitor queue age, failures, and saturation.
- Use a transactional outbox when a database change must produce an event, preventing loss between commit and publication. Document at-least-once delivery, deduplication, required ordering, and eventual consistency; do not promise exactly-once delivery.
- Version contracts and events, preserve compatibility during evolution, and use expand/contract migrations. Set PostgreSQL, pool, read-replica, and partitioning limits only when supported by measurements; document consistency and replica lag.
- Plan gradual deployment and rollback, health checks, telemetry, resource limits, and failure tests. Define an initial API availability SLO of 99.9% per month, with documented window and exclusions; this is a project goal, not a demo guarantee.
- Document backups, recovery, and restore rehearsals. Propose an RPO of 24 hours and RTO of 4 hours for the demo, subject to validation against infrastructure and costs.

### Development and audit

- Maintain a backlog with acceptance criteria, architecture decisions in ADRs, C4 diagrams, a domain model, OpenAPI contracts, and event documentation. Each significant change records its motivation, alternatives, risks, and operational impact.
- Use short-lived branches and pull requests with a description, review, required checks, and traceable history. Apply semantic versioning when public versions exist; define compatibility and schema-change policies.
- Adopt [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/) throughout the repository, using type(scope): description. Guidance and examples are in [AGENTS.md](AGENTS.md#commits).
- All branches, including Codex-created branches, use `<type>/<lowercase-kebab-case-description>`; the `codex/` prefix is not allowed. The active GitHub `Block codex branch creation` ruleset rejects creation of `codex/*` refs. Install the repository hooks with `bash scripts/install-git-hooks.sh`. The `Conventional Commits` workflow's `validate` check verifies branch names and new commit subjects on pushes and pull requests. Protect `master` with a ruleset that requires pull requests, this status check, and linear history. Allow Rebase and merge so the validated commit subjects remain in the integrated history.
- Enable GitHub's automatic deletion of merged pull request branches. The hook installer also enables `fetch.prune`; the `post-merge` and `post-checkout` hooks remove a short-lived topic branch only after its configured upstream has been pruned and every branch commit is already present on the default branch, including patch-equivalent rebased commits. A standalone fetch does not run cleanup; use the script directly for immediate cleanup. Hooks retain branches checked out in any worktree. Run `git fetch --prune` before `bash scripts/cleanup-merged-branches.sh --dry-run` to inspect eligible branches for retroactive cleanup.
- Python with typing, Ruff, and mypy or Pyright; TypeScript in strict mode, ESLint, and Prettier. Automate formatting and checks. Keep functions cohesive, dependencies explicit, and domain rules independent of frameworks.
- Test strategy: unit tests for critical rules; integration tests with real databases and queues in an isolated environment; API/event contracts; end-to-end journeys; accessibility, security, and load tests. Data and the clock must be controllable for reproducible results.
- CI runs checks for each change; CD promotes versioned artifacts after the defined controls pass. Document deployment, rollback, incident, restore, and blameless post-incident runbooks.
- **Acceptance:** the repository can run documented checks and link requirements, decisions, code, tests, and operations; logs and audit events identify actor, action, resource, time, and correlation, with tamper protection and restricted access.

### Data reliability

- Define the owner, source, schema, validations, precision, expected update frequency, and lineage for each dataset. Validate input, store metadata, and quarantine invalid records with a reason and a reprocessing option.
- Use database constraints, unique keys, transactions, and concurrency control; document deduplication and reconciliation. Show the reference date, source, quality, and update state to the user.
- Monitor completeness, duplication, delay, failures, and discrepancies. Maintain reference datasets, integrity tests, and change history; perform periodic reconciliation and recovery exercises.
- **Acceptance:** demonstrate lineage from source to result, handling of invalid and repeated data, restoration, and reconciliation with reproducible cases. Define thresholds by source and clearly mark estimated or unavailable data.

### Atlas-specific rules

- Use Decimal or decimal types for monetary values, with explicit currency, scale, rounding, and FX date; avoid floating point for balances and orders. Document formulas, calendars, and handling of corporate actions, adjusted prices, and missing data.
- Transactions are immutable records corrected through reversal entries with an audit trail. Guarantee atomicity and concurrency control to prevent overselling; reconcile calculated positions with source transactions.
- Version prices and calculation assumptions so reports can be reproduced. Stale or incomplete prices must be flagged and never silently substituted.
- Test known financial examples, concurrent transactions, repeated imports, and discrepancies. Separately measure ingestion and portfolio recalculation time by volume.

</details>

> Planning reference proposal. It does not describe implemented features or guarantee the absence of failures. Numbers are initial goals to calibrate after measurement; decisions and costs should be reviewed before deployment.

### 1. Boundaries and structure

Use a product monorepo with apps/web (Next.js), apps/api (FastAPI), apps/worker, packages/contracts (generated schemas), infra (Terraform and local composition), docs/adr, docs/runbooks, and tests. Python domain, application, and infrastructure packages can start under apps/api and be shared with the worker through an installable package; no worker should import HTTP handlers. Apply Ruff, type checking, and import rules to prevent the domain from depending on FastAPI, SQLAlchemy, or an external SDK.

DDD organizes contexts and vocabulary; hexagonal architecture defines inbound and outbound ports. Use cases coordinate transactions; entities and pure functions enforce invariants; adapters implement ports. External DTOs are not domain entities. Avoid abstractions for dependencies without a concrete need. Evolving to independent services requires an ADR with a measured bottleneck, network costs, observability, consistency, and data ownership.

#### Initial decisions

| Topic | Initial choice | Trade-off and review trigger |
|---|---|---|
| Backend | FastAPI, Pydantic, SQLAlchemy 2, and PostgreSQL; Alembic migrations | Stateless API; separate workload or database when measurements show saturation. |
| Tasks | Celery with Redis as broker, PostgreSQL as state record, and an outbox | Redis/broker is not the source of truth; configure persistence, recovery, and reconciliation. Evaluate a managed durable broker when requirements call for it. |
| Frontend | Next.js, React, strict TypeScript, TanStack Query/Table, and accessible components | Use Server Components when useful; private caches must respect identity and authorization. |
| Infrastructure | Local Docker Compose; target ECS/Fargate, RDS PostgreSQL, S3, managed Redis, and Terraform | Cloud validation depends on budget and account; do not assume high availability on a single instance. |
| Identity | OIDC with a dedicated provider; server/BFF-managed session cookie | Choose the provider through an ADR; do not keep sensitive tokens in localStorage. |

### 2. Identity, boundaries, and security

- The browser uses a session through an appropriately configured Secure, HttpOnly, SameSite cookie; the BFF authenticates with OIDC Authorization Code + PKCE and keeps tokens on the server. Regenerate the session at login, expire and revoke sessions, and require configurable MFA for privileged roles. For mutable endpoints, validate a CSRF token and origin; restricted CORS does not replace CSRF protection. Define logout and inactivity policy.
- The API validates issuer, audience, signature, expiration, and scope of tokens intended for it. A worker uses a separate service identity. Do not trust an organization ID sent by the client: derive it from the session and confirm membership. Every query and mutation filters by organization and resource; isolation policies and tests are mandatory. PostgreSQL RLS can add defense in depth with correctly configured transactional connections, but does not replace application authorization.
- Authorization considers role and context: organization, resource, ownership, and action; deny by default. Separate administration, read, edit, and audit access. The database, queues, and storage are not publicly exposed. For private exports, the API authorizes each new download. If the product chooses a direct temporary URL, document the window during which possession of the link grants access after revocation.
- TLS in transit, encryption at rest, and managed KMS; secrets in Secrets Manager or an equivalent service with rotation and no secrets in Git. IAM by role and resource, private network, explicit egress rules, rate limits, and quotas by user/organization. Validate payloads, MIME type, and size; use parameterized queries and security headers, including a CSP tested for Next.js.
- Model threats and trust flows with STRIDE; map controls to versioned requirements in [OWASP ASVS 5.0](https://asvs.owasp.org/) and, for an AI product, [OWASP LLM Top 10](https://genai.owasp.org/llm-top-10/). Inventory data, classification, retention, and deletion; record decisions about third parties and data transfers. Logs omit credentials, documents, and unnecessary personal data.
- CI blocks detected secrets and failures above a defined severity, analyzes code, dependencies, images, and Terraform, generates an SBOM, and records exceptions with an owner and deadline. Pin versions in lockfiles; update through reviewable PRs. Audit records include actor, action, resource, organization, outcome, UTC timestamp, and correlation ID, with restricted access, configured retention, and tamper protection. Do not confuse operational logs with the audit trail.

### 3. HTTP contracts and boundaries

- Use the /api/v1 prefix, UTF-8 JSON, and UTC timestamps in RFC 3339. Use opaque UUIDs; financial or document dates retain their source date and timezone separately. Monetary and decimal fields are JSON strings to preserve precision. traceparent and X-Request-ID correlate requests and tasks without sensitive data.
- OpenAPI is the source of the HTTP contract; generate the TypeScript client and check breaking changes in CI. Errors follow [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) application/problem+json: sanitized type, title, status, detail, and instance; never include a stack trace. Distinguish 400/422 (input), 401, 403, 404, 409 (conflict), 429 (with Retry-After), and 5xx. Define and maintain the policy for 404 on unauthorized resources when needed to prevent enumeration.
- Lists have page limits, stable ordering, and an opaque signed cursor bound to filters and organization. Limit expensive queries; indexes and plans must match actual filters. Mutations accept an idempotency key scoped by organization, actor, and operation, with payload hash, result, and expiration: the same key and payload return the previous result; a different payload returns 409. Persist the key and effect in the same commit; define concurrent-request and 5xx handling.
- Long-running processes return 202 with the task resource URL, status, progress when available, and correlation. Specify states and transitions by domain; repeated POSTs do not duplicate effects. Do not promise a percentage when progress cannot be measured.

### 4. Consistency, queues, and persistence

- Apply NOT NULL, CHECK, UNIQUE, foreign keys, indexes, and transactions to shared invariants. Concurrent requests use a row lock or optimistic versioning as appropriate. Do not hold a transaction open during a network call; define isolation and lock acquisition order.
- Store state changes and outbox events in the same transaction. An independent publisher delivers at least once; consumers keep an inbox keyed by event_id and apply the effect and deduplication in the same commit. Events include ID, type, version, occurrence, organization, and correlation; do not carry documents or secrets. Guarantee ordering only where explicitly implemented. See the [AWS transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html).
- Celery requires idempotent tasks, time limits, acknowledgment policy, retries with backoff/jitter, an implemented and monitored dead-letter/quarantine path, and reconciliation of stuck tasks. Configure connection and concurrency limits; test worker or Redis loss and failures between publication and acknowledgment. Do not call Redis alone a durable queue or promise exactly-once delivery.
- Evolve the database with expand/contract: additive change, application compatible with both schemas, verifiable batched backfill, read switchover, and later removal. Before deployment, check lock duration, rollback compatibility, and recovery plan. Rehearse backup and restore in a separate environment.

### 5. Frontend, accessibility, and performance

- Define a design system with tokens, semantic components, error/empty/loading states, and accessible forms. Modals have controlled focus; include skip links, heading hierarchy, and aria-live for progress; tables have headers, navigation, and chart alternatives. Test virtualization with screen readers; provide accessible pagination when needed.
- The interface supports US English (`en-US`), Brazilian Portuguese (`pt-BR`), and Spanish (`es`). Use the browser's language preference when there is no saved selection, fall back to `en-US` for unsupported languages, and persist a user's explicit selection. Keep product copy in locale catalogs and all project documentation in US English. The color theme follows the system until a user chooses light or dark, and portfolio values can be hidden across the workspace.
- The web root layout and page resolve these non-sensitive preferences from cookies and the locale fallback from `Accept-Language` using Next.js 16 asynchronous request-time APIs. This makes the rendered route request-dependent; do not put it behind a shared cache that can serve one user's locale or preferences to another. Preference cookies contain no portfolio data.
- Target [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) without claiming conformance before a full evaluation. Combine automated axe checks with manual keyboard, zoom, and screen-reader reviews on essential journeys. Document browser/assistive technology combinations and identified issues.
- Use Server Components where appropriate and Client Components only for interaction. Do not put private content in a shared cache; invalidate and partition caches by session/organization and on revocation. TanStack Query handles invalidation and states; pagination, accessible virtualization, and bundle splitting are guided by measurement. Do not put secrets in HTML, bundles, or NEXT_PUBLIC_* variables.
- Initial goals: p95 < 300 ms for reads and < 500 ms for simple writes, without external dependencies, under specified load and environment. Long-running tasks and external calls have separate objectives. In the field, target p75 LCP ≤ 2.5 s, INP ≤ 200 ms, and CLS ≤ 0.1; without real traffic, publish only clearly identified lab measurements.
- Establish a baseline with k6/Locust, EXPLAIN (ANALYZE, BUFFERS) in a safe environment, Python profiling, and browser metrics. Record dataset, concurrency, warmup, duration, resources, percentiles, and errors. Change indexes, caching, and scale only after identifying a bottleneck; include a regression check with the change.

### 6. Operations and reliability

- OpenTelemetry propagates context across browser, API, outbox, and worker. Use structured logs, RED metrics (requests, errors, and duration), and USE saturation metrics; dashboards cover queues, database, cache, and dependencies. Avoid user or document IDs as high-cardinality metric labels. Alerts point to runbooks and actionable symptoms.
- Propose 99.9% success of eligible monthly requests, measured at ingress. With 100,000 eligible requests, the error budget is 100 failures. Count 5xx, timeouts, and saturation rejections as failures. Exclude invalid requests, correct access denials, and identified client quota excess. Document maintenance exclusions. Also measure completion of jobs accepted with 202 by creation cohort and journey deadline, counting overdue pending jobs. [Google SRE Workbook](https://sre.google/workbook/implementing-slos/)
- Propose RPO 24 h and RTO 4 h for the demo; choose backups, retention, and replication that meet them and prove it with a restore, including objects and database. SLO, RPO, and RTO are not results without evidence. Multi-AZ distribution and failover add cost and require testing and an ADR.
- Runbooks cover provider outage, queue failure, database saturation, credential leak, restore, deployment, and rollback. Include detection, mitigation, owner, communication, verification, and post-incident review. Progressive deployment requires health checks and a rollback plan; destructive migrations may prevent simple rollback.

### 7. Delivery process

1. Refine the problem, actor, rules, constraints, acceptance criteria, risks, and example data; use an ADR for significant changes.
2. Use a short-lived branch and PR with context, decisions, migrations, and validation instructions; require human review or document an individual checklist for a solo project.
3. CI: lint/format/types, domain and PostgreSQL/Redis integration tests, contracts, automated accessibility, security analysis, and image builds. Run E2E and load checks in an appropriate pipeline without real data.
4. Publish an artifact identified by commit; deploy to a demo environment after checks; perform a smoke check, observe, and document rollback. Configure production actions when infrastructure exists.
5. Definition of done: criteria met; failures and security addressed; relevant tests, docs/runbooks, and observability updated; accessibility reviewed; reproducible evidence recorded.

### 8. Documentation structure and traceability

Each requirement needs an identifier, verifiable criterion, and link to an issue, ADR, code, and evidence. Maintain docs/adr/ (context, decision, consequences, and status), docs/runbooks/, contracts, data model, failure flows, tests, and results. A personal project does not prove production experience with real users; distinguish demos, simulated tests, and real use. Sources consulted in December 2026: OWASP, W3C, AWS, and the RFCs linked above.

### Decisions for developing and operating the first version

Checks in this section are proposed criteria for the corresponding implementation stages. Priority follows the point at which an error begins to affect the user.

| Stage | Development problem | Design decision and expected evidence |
|---|---|---|
| First clone | The database accepts connections after the API starts, or each replica tries to migrate it. | Compose waits for a healthy database, runs one migrator, and releases API and workers after success. The demo uses synthetic data with a fixed seed and local adapters for paid dependencies. Verify both a clean start and a restart with existing volumes. [Docker Compose](https://docs.docker.com/compose/how-tos/startup-order/) |
| First module | A worker writes directly to another domain's tables and becomes coupled to their structure. | Assign one owning module to each business table. Calls across contexts use use cases or versioned read contracts. In the PR, review dependency direction and verify the domain loads without starting a database or HTTP server. [Bounded Context](https://martinfowler.com/bliki/BoundedContext.html) |
| First session | A connection reused by the pool carries another organization's context. | Set context per transaction, including in workers. With RLS, separate migration and runtime roles and remove owner and policy-bypass privileges from the runtime role. Use composite foreign keys for private-resource relationships. Exercise two organizations successively on the same pool after both success and rollback. [PostgreSQL RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) |
| Login | Concurrent tabs renew the same session and invalidate the newly issued token. | The BFF shares the session across replicas and serializes renewal per session. Bind the callback to the initiated flow and register exact callbacks. Verify concurrent renewal, logout, and expired callback behavior. [IETF OAuth Security BCP](https://www.rfc-editor.org/rfc/rfc9700) |
| First concurrent endpoint | A synchronous call blocks the event loop or concurrent tasks share transaction state. | Use an async client for I/O in an async handler, one SQLAlchemy session per unit of work, and a separate session for every concurrent task. Budget connections as replicas × processes × pool limit, plus workers and operational reserve. Test a lightweight route while a heavy import runs. [FastAPI](https://fastapi.tiangolo.com/async/) · [SQLAlchemy asyncio](https://docs.sqlalchemy.org/en/20/orm/extensions/asyncio.html) |
| Two concurrent changes | Two tabs overwrite a valid metadata edit. | Return a strong ETag for the editable representation and require If-Match on PATCH. Check the version in the same UPDATE. A stale version returns 412 and the screen preserves the local edit for comparison. The idempotency key still identifies repeated attempts of one command. [HTTP Semantics §13.1.1](https://www.rfc-editor.org/rfc/rfc9110#section-13.1.1) |
| First long-running task | A message returns to the queue while processing. An old worker finishes after its replacement. | For late-acknowledged tasks, limit each unit's duration relative to Redis's visibility window. Persist the attempt and lease deadline in the database. Accept completion only if the attempt ID is still current. Keep the broker separate from an evictable cache. The acceptance rehearsal stops a worker after writing the effect but before acknowledgment. The final state must contain one publishable result. [Celery with Redis](https://docs.celeryq.dev/en/stable/getting-started/backends-and-brokers/redis.html) |
| Second migration in parallel | Two valid PRs create Alembic revisions with the same parent. | On the state to be merged into the main branch, verify one head for the selected history. If branches diverge, review semantic conflicts before adding a merge revision. Rehearse migration from a populated previous release and from an empty database. [Alembic](https://alembic.sqlalchemy.org/en/latest/branches.html) |
| Second web replica | A tab opened before deployment requests a resource from a version already removed. | Deploy the same image to all replicas in the release, identify the deployment, and retain previous assets during transition. Validate form submission and navigation in an old tab during a version change. Revalidate the session on the server for private pages. [Next.js with multiple instances](https://nextjs.org/docs/app/guides/self-hosting) |
| First demo | A table is fast in the lab but loses context when paged with the keyboard. | Publish results by journey and device with sample count, error rate, and percentiles. With a screen reader, verify header, row, unit, sorting, and focus destination after an update. Use an HTML table for reading with identifiable action controls. [Web Vitals](https://web.dev/articles/vitals) · [W3C Table Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/table/) |
| First promotion | A tag moves or two runs try to change the same infrastructure. | Build an image once, promote by digest, and verify the workflow attestation and allowed commit. Associate the SBOM with the digest. Serialize applies per environment through a Terraform backend with locking enabled. In rehearsal, reject an unexpected image digest and make the second operation wait or fail before changing state. [GitHub Artifact Attestations](https://docs.github.com/en/actions/concepts/security/artifact-attestations) · [Terraform State Locking](https://developer.hashicorp.com/terraform/language/state/locking) |

**Telemetry and cost.** Collect request, task, and error counters before trace sampling. Measure queue delay from the commit that requested work to the start of the attempt. Measure perceived duration until a usable result. Include the correlation ID in logs with limited retention. In the capacity rehearsal, publish estimated cost per thousand operations with region, instance size, and volume used. This enables comparison of latency improvements with additional resource consumption. [OpenTelemetry Sampling](https://opentelemetry.io/docs/concepts/sampling/)

**Human review.** For each increment, the issue stores a reproducible example and expected result. The PR references the affected rule and includes journey evidence, including failure paths. Record an observable trigger for revisiting the decision in the ADR. The first recovery exercise starts with an isolated database, objects, and identities and ends when a person can use a reconciled journey. Measure RTO over that interval and RPO from the latest recovered business record.

