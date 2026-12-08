# ADR-0002: Attempt-gated asynchronous analytics jobs

- **Date:** 2026-12-07
- **Status:** accepted
- **Deciders:** Atlas project maintainers

## Context

Simulations and reports must return quickly, persist the exact inputs they used, and survive worker retries. The existing API uses a transactional outbox and Celery, but the publisher can enqueue an event more than once and the current worker path has no durable attempt lease. Reports also write private artifacts to local S3-compatible storage.

## Decision

Keep simulation and report work in the existing API and Celery worker. Persist each portfolio-scoped job, immutable input manifest, current attempt ID, attempt number, and lease deadline in PostgreSQL. Every enqueue receives a new attempt ID; workers may publish a result only while that ID is current. Authorize status and download through the portfolio and organization scope. Never call the ledger mutation path for a simulation. Publish a report as ready only after its private artifact and checksum are stored against the same manifest and current attempt.

## Alternatives Considered

### Treat the broker message as the job record
- **Pros**: No additional persistence model.
- **Cons**: Retries and duplicate delivery cannot prove which inputs or attempt produced a result.
- **Why not**: The job state and reproducibility manifest must survive broker delivery and worker restarts.

### Accept completion from any worker attempt
- **Pros**: The last worker to finish could update the job directly.
- **Cons**: An older worker can overwrite a newer retry or publish a stale artifact.
- **Why not**: Only the current persisted attempt may finalize results.

## Consequences

### Positive
- Duplicate enqueue and late worker completion cannot create a second authoritative result.
- Job status, retry, report authorization, and manifest state can be audited.
- Simulations remain isolated from the ledger.

### Negative
- Job attempts, lease recovery, and artifact cleanup require explicit database state and tests.
- A failed attempt can leave a private orphan object until cleanup removes it.

### Risks
- A lease that is too short can permit duplicate work; completion gating protects published state while the lease and retry policy are tested.
- New report jobs remain unenrolled by default under [ADR-0005](0005-report-artifact-retention.md). Any existing per-job expiry snapshot remains authoritative; physical cleanup is disabled unless a future decision amends the ADR and explicitly enables it.
