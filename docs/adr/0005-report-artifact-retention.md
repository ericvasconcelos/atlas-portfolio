# ADR-0005: Retain and clean up scenario report artifacts

- **Date:** 2026-12-07
- **Status:** proposed; approval pending
- **Deciders:** Atlas project maintainers
- **Related:** [ADR-0004](0004-simulation-scenario-reports.md)

## Context

ADR-0004 defines reproducible, portfolio-authorized scenario reports and includes a nullable `expires_at` field. It does not select a report-artifact lifetime or define physical object cleanup. The proposed policy below was supplied for review but has not been approved.

## Proposed decision

- Make each newly created report's JSON artifact available for 30 consecutive days from its first successful publication, with a persisted UTC deadline.
- Preserve the frozen manifest, manifest checksum, source simulation, result, and reproduction metadata for the lifetime of the portfolio, subject to existing portfolio authorization.
- Keep legacy reports unenrolled with `expires_at = null`. A job records policy enrollment when it is created, so a queued legacy job completed or retried after activation remains unenrolled.
- Regenerate an expired report from its same frozen simulation into a new report with a new ID and an independent deadline. The report manifest and deterministic bytes remain reproducible.
- Keep import-file retention independent from report-artifact retention.

## Implementation prepared while approval is pending

The application defaults `REPORT_RETENTION_DAYS` to unset and `REPORT_CLEANUP_ENABLED` to false. A nullable `retention_days` snapshot is stored on report jobs at creation; old rows remain null. A successful current attempt sets `expires_at` after the private artifact is written. Retention metadata is outside the frozen manifest and its hashes.

The API derives `expired` when server UTC time is greater than or equal to `expires_at`, and download returns HTTP 410 at that boundary even if cleanup has not run. The cleanup task selects only completed, enrolled report jobs whose deadline has passed and which still reference an artifact key. It rechecks each job and key under a row lock, deletes the object idempotently, then clears only the storage reference. The manifest and checksum remain available through the authorized status API. Downloads hold the same row lock through storage reads to serialize with cleanup.

The one-off cleanup command defaults to dry-run and limits each batch to 500 items. Periodic execution uses an opt-in Compose profile and requires `REPORT_CLEANUP_ENABLED=true`. Neither the retention duration nor periodic cleanup is activated by this proposed decision.

## Alternatives considered

### Retain report objects indefinitely

- **Pros:** No expiry state or cleanup job is needed.
- **Cons:** Private storage use grows for the lifetime of the portfolio.
- **Status:** Current behavior until the proposal is approved.

### Expire from report creation time

- **Pros:** A single deadline can be computed when the request is accepted.
- **Cons:** Slow queues and retry delays consume user availability before an artifact has been published.
- **Why not proposed:** The requested lifetime starts at first successful publication.

## Consequences and limitations

- Exact expiry is enforced by the API, independent of cleanup schedule.
- A cleanup failure leaves the storage key available for another attempt. Deleting an already absent object is safe.
- CSV import objects, active artifacts, and legacy reports are not cleanup candidates.
- Stale attempt-specific objects with no current database reference may remain orphaned. This cleanup does not delete them because a safe job/key association is unavailable.
- Actual destructive execution remains gated on approval and an explicit operator configuration.

## Decision needed

Approve or change the proposed 30-day lifetime and authorize enabling retention enrollment and periodic artifact deletion. Until that decision is recorded, leave both runtime controls disabled.
