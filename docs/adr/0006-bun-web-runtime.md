# ADR-0006: Use Bun for the web application and JavaScript tooling

- **Date:** 2026-12-07
- **Status:** accepted
- **Deciders:** Atlas project maintainers

## Context

Atlas has one JavaScript package in `apps/web`. Its development server, production image, contract generation, and browser tests need a consistent runtime and dependency tree. The API, migrations, and background jobs use Python.

## Decision

Use Bun as the package manager and runtime for all JavaScript and TypeScript commands. Pin the version in `package.json` and the web Docker image. Use frozen installs in CI and Docker, and pass `--bun` to run local tools whose executable headers select Node.js.

## Alternatives considered

Keeping Node.js for command-line tools would require a second runtime in the web environment. Moving the lockfile to a root workspace would add configuration for a single package. Keep the lockfile alongside the package manifest and revisit workspaces if Atlas adds another package.

## Consequences

The migration preserves dependency versions and integrity hashes. The image build checks the committed API types before compiling Next.js. A contract mismatch requires explicit regeneration and review.

With Bun 1.4.5, Playwright 1.56.1 can exit successfully before discovering tests. The `test:e2e` script sets `PW_DISABLE_TS_ESM=1` so Bun handles TypeScript loading. CI checks the JSON report for completed tests. Revisit the flag on upgrades by comparing discovery counts and running the full browser suite without it.
