# Atlas Portfolio

Read [README.md](README.md) to understand the product and [README-TECHNICAL.md](README-TECHNICAL.md#technical-specification) for architecture, financial rules, and acceptance criteria. The project is in the planning stage. Adapt examples and commands to the structure and tools that actually exist.

## Project language

Use US English (`en-US`) for project documentation, comments, human-facing identifiers, commit messages, agent profiles, and skill instructions. The product interface supports US English (`en-US`), Brazilian Portuguese (`pt-BR`), and Spanish (`es`). Keep interface translations in their locale catalogs and provide a language selector. Use the browser language when no saved preference exists, default to `en-US` when unsupported, and persist the user's selection. Keep documentation and examples in English.

## Commits

Use [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/) for every repository commit. Format the first line as `type(scope): description`, with an optional scope and a clear description of the change. Examples: `feat(api): add portfolio creation`, `fix(import): prevent duplicate transactions`, and `docs: document the local environment`.

Use `feat` for features and `fix` for fixes. Other suitable types include `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`, and `style`. For breaking changes, add `!` after the type or scope and explain the change in the body or a `BREAKING CHANGE:` footer. Add a body and footers when context, impact, or references need explanation.

## Branches

Use short-lived branches named `<type>/<lowercase-kebab-case-description>`, such as `feat/csv-import` or `fix/cash-rounding`. Use the commit types above, plus `revert`, for `<type>`. This convention applies to every branch, including branches created by Codex; do not use the `codex/` prefix. The default branch `master` is reserved.

After cloning, install the repository's Git hooks with `bash scripts/install-git-hooks.sh`. The hooks check commit subjects, local branch reference updates, and outgoing pushes. GitHub Actions repeats the branch and commit checks for pushes and pull requests.

## ECC resources in Codex

The skills in `.agents/skills/` use [ECC 2.2.3, revision `4adeee6`](https://github.com/affaan-m/ECC/tree/4adeee6732a12d1540f49a4d50a38ce8c97f9a53). Agent profiles and workflows with the `ecc-` prefix are local adaptations. The license is in [LICENSE-ECC](LICENSE-ECC).

Open Codex at the Atlas root. In a new chat, type `$` to select a skill or mention its name in your request. To delegate work, explicitly request the desired agent. Profiles in `.codex/agents/` inherit the session's model and permissions.

### Planning and architecture skills

| Skill | Purpose |
|---|---|
| `$blueprint` | Breaks large projects into stages, dependencies, and verifiable deliverables. |
| `$intent-driven-development` | Turns ambiguous or high-impact requirements into acceptance criteria. |
| `$architecture-decision-records` | Records decisions, alternatives, and consequences in ADRs. |
| `$api-design` | Guides resources, methods, errors, pagination, and API versioning. |
| `$contract-first` | Coordinates frontend and backend work through verifiable contracts such as OpenAPI. |
| `$hexagonal-architecture` | Guides boundaries between the domain, use cases, and adapters. Adapt examples to the Python stack. |
| `$change-impact` | Analyzes changes across modules, contracts, data, and deployment. |

### Implementation skills

| Skill | Purpose |
|---|---|
| `$fastapi-patterns` | Guides schemas, dependencies, authentication, async work, and transactions in FastAPI. |
| `$python-patterns` | Supports decisions about Python structure, typing, and practices. |
| `$postgres-patterns` | Guides PostgreSQL schemas, indexes, queries, and access policies. |
| `$database-migrations` | Guides safe migrations, backfills, and expand/contract. Adapt examples to Alembic. |
| `$redis-patterns` | Guides caching, connections, keys, and other Redis usage. |
| `$error-handling` | Guides errors, retries, and failure communication. |
| `$frontend-patterns` | Supports React and Next.js components, state, and performance. |
| `$frontend-a11y` | Supports semantic HTML, forms, focus, and keyboard navigation. |

### Testing, security, and delivery skills

| Skill | Purpose |
|---|---|
| `$tdd-workflow` | Guides the test, implementation, and refactoring cycle. |
| `$python-testing` | Guides Python tests with pytest, fixtures, and parametrization. |
| `$react-testing` | Guides component and interaction tests. |
| `$e2e-testing` | Guides user-flow tests with Playwright and flaky-test diagnosis. |
| `$verification-loop` | Organizes build, type, lint, test, security, and change checks. |
| `$security-review` | Supports reviews of authentication, authorization, input, secrets, and data exposure. |
| `$docker-patterns` | Guides Dockerfiles, Compose, networks, and volumes. |
| `$deployment-patterns` | Guides CI/CD, health checks, and rollback. |
| `$terraform-patterns` | Guides Terraform configuration, state, and workflows. |

During planning, use these skills to review contracts and acceptance criteria. During implementation, use the commands defined by Atlas and record any unavailable checks.

## Agents

Agents are local profiles in `.codex/agents/`. Choose the profile that fits the delegated work.

| Agent | Responsibility |
|---|---|
| `ecc-planner` | Plans complex features and refactors. |
| `ecc-architect` | Examines architecture, module boundaries, and technical decisions. |
| `ecc-code-reviewer` | Reviews correctness, regressions, and maintainability. |
| `ecc-fastapi-reviewer` | Reviews FastAPI, validation, transactions, and async work. |
| `ecc-python-reviewer` | Reviews Python, calculations, and financial invariants. |
| `ecc-database-reviewer` | Reviews PostgreSQL, concurrency, isolation, and migrations. |
| `ecc-react-reviewer` | Reviews React components, state, and caching. |
| `ecc-typescript-reviewer` | Reviews typing and contracts. |
| `ecc-a11y-architect` | Reviews accessibility and user flows. |
| `ecc-security-reviewer` | Reviews access controls, input, and data protection. |
| `ecc-silent-failure-hunter` | Looks for hidden failures such as missing prices or partial imports. |
| `ecc-pr-test-analyzer` | Identifies test gaps and acceptance criteria. |
| `ecc-performance-optimizer` | Investigates bottlenecks using measurements. |
| `ecc-doc-updater` | Updates documentation based on code, contracts, and evidence. |

## Workflows adapted from ECC commands

The workflows below are adapted as local skills. Invoke them by name with `$`.

| Workflow | Purpose |
|---|---|
| `$ecc-plan` | Plans a feature or complex change. |
| `$ecc-feature-dev` | Takes a feature from requirements through verification. |
| `$ecc-code-review` | Reviews local changes or a pull request. |
| `$ecc-fastapi-review` | Reviews FastAPI changes. |
| `$ecc-python-review` | Reviews Python and financial calculations. |
| `$ecc-react-review` | Reviews React and Next.js changes. |
| `$ecc-build-fix` | Investigates and fixes build and typing errors. |
| `$ecc-refactor-clean` | Refactors and removes redundant code while preserving behavior. |
| `$ecc-react-test` | Creates or adjusts behavioral tests for React components. |
| `$ecc-test-coverage` | Analyzes coverage and relevant test gaps. |
| `$ecc-review-pr` | Reviews a pull request for behavior, security, and tests. |
| `$ecc-update-docs` | Updates documentation based on implementation and contracts. |
| `$ecc-pr` | Prepares and creates a pull request when authorized. |

## Example

> Use `$api-design` and the technical README to detail the preview and confirmation contract for CSV imports. Include the portfolio base version, idempotency, and conflicts. Deliver the contract as text.
