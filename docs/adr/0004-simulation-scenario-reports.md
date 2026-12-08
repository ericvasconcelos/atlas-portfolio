# ADR-0004: Generate reports from frozen simulation jobs

- **Date:** 2026-12-07
- **Status:** accepted
- **Deciders:** Atlas project maintainers

## Context

Stage 9 requires a reproducible scenario report with sources, calculation version, assumptions, and gaps. Stage 7 exposes only a fictional attribution example; the ledger does not support real cross-currency or period-return attribution. A general portfolio performance report would claim unsupported calculations.

## Decision

Create a report only from a completed, portfolio-scoped simulation job. Freeze the source simulation manifest and result into a report manifest. Define its period as the valuation instant and knowledge cutoff used by that simulation, and state that the report explains one hypothetical trade rather than actual portfolio performance. Generate a deterministic JSON artifact and serve downloads only through a portfolio-authorized API route. Store the artifact under an attempt-specific private object key and publish it only when the current attempt finalizes with the matching manifest hash.

The job contract retains a nullable expiry field. Under [ADR-0005](0005-report-artifact-retention.md), new jobs remain unenrolled by default, while any already-persisted per-job deadline continues to control status and download expiry. Physical cleanup remains disabled.

## Alternatives Considered

### Generate a portfolio performance report
- **Pros**: Broader reporting value.
- **Cons**: The repository has no supported historical return series for a user's actual portfolio; the existing attribution example is fictional and isolated.
- **Why not**: It would present unsupported results as if they described the user's portfolio.

### Export a valuation snapshot without its scenario
- **Pros**: Smaller report input.
- **Cons**: Omits the simulated trade, its assumptions, and the before/after result.
- **Why not**: It would not satisfy the reproducible scenario report requirement.

## Consequences

### Positive
- Each artifact can be reproduced from a persisted simulation manifest and calculation version.
- The report makes its single-instant scope explicit and cannot be mistaken for return attribution.
- Download authorization remains under the existing portfolio and organization access checks.

### Negative
- The report covers one completed simulation and is not a general portfolio statement.
- A private object may remain orphaned after a failed stale attempt until storage cleanup is defined.

### Risks
- New-job retention enrollment and physical object cleanup follow [ADR-0005](0005-report-artifact-retention.md). New reports have no `expires_at` by default; the API continues to honor any existing persisted deadline and must not report an artifact ready after its expiry.
