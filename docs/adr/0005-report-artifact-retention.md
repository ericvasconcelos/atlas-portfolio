# ADR-0005: Retain and clean up scenario report artifacts

- **Date:** 2026-12-07
- **Status:** accepted
- **Deciders:** Atlas project maintainers
- **Related:** [ADR-0004](0004-simulation-scenario-reports.md)

## Context

ADR-0004 defines reproducible, portfolio-authorized scenario reports and includes a nullable `expires_at` field. It does not select a report-artifact lifetime or define physical object cleanup. This decision records the retention behavior that preserves existing data and application behavior.

## Decision

- Retain each newly created report's private JSON artifact for the lifetime of its portfolio by leaving the retention enrollment unset. The API continues to require existing portfolio authorization for status and downloads.
- Do not enroll new report jobs in automatic expiry. Environments applying this decision must keep `REPORT_RETENTION_DAYS` unset so new jobs store no retention snapshot and have `expires_at = null`.
- Keep `REPORT_CLEANUP_ENABLED=false` and do not start the `report-cleanup` Compose profile in environments applying this decision. No report objects are deleted by the cleanup task under those settings.
- Keep import-file retention independent from report-artifact retention.
- Preserve any already-persisted expiry snapshots and existing environment configuration; existing jobs with an `expires_at` deadline continue to expire at that deadline. This decision does not rewrite existing rows or environment settings.

The checked-in defaults in `.env.example` leave new jobs unenrolled and physical cleanup disabled. Existing environment overrides take precedence, so operators must inspect and align the effective API, worker, and scheduler settings before treating this policy as active in a deployment. The local demo settings were verified as `REPORT_RETENTION_DAYS` unset and `REPORT_CLEANUP_ENABLED=false`; this decision does not change any deployed environment. Expiry enforcement continues for existing jobs that have a persisted deadline. Any proposal to enroll new jobs or enable physical deletion must amend this ADR, review existing enrolled data and deployment configuration, and obtain an explicit operator rollout decision before changing runtime settings.

## Alternatives considered

### Expire artifacts 30 days after first successful publication

- **Pros:** Bounds private object-storage growth while giving every successfully published report the same download window.
- **Cons:** Deletes report artifacts that users may still need. It changes existing retention behavior and requires an approved retention period and rollout.
- **Status:** Not adopted. Reconsider only through a later approved decision.

### Expire artifacts from report creation time

- **Pros:** A single deadline can be computed when the request is accepted.
- **Cons:** Queue and retry delays consume artifact availability before publication.
- **Status:** Not adopted.

## Consequences and limitations

- In environments aligned with this policy, newly created report artifacts without a persisted deadline remain available until the portfolio is deleted, subject to existing authorization and storage availability. Existing jobs with a persisted deadline continue to expire normally. Deployments with environment overrides retain their configured behavior until an operator reviews them.
- Object-storage usage can grow over time; operators must monitor capacity until a future retention decision changes this policy.
- `expires_at` remains nullable in the contract and database. New reports are not enrolled under the current defaults; existing per-job deadlines continue to mark jobs expired and return HTTP 410 at the existing boundary.
- The cleanup CLI and scheduler remain available for isolated tests and a future approved policy, but the current decision does not authorize running them against demo or production data.
- Import files, report manifests, checksums, simulation inputs, and results continue to follow their existing independent retention behavior.

## Review trigger

Revisit this ADR before enabling a non-empty `REPORT_RETENTION_DAYS`, setting `REPORT_CLEANUP_ENABLED=true`, or starting the periodic cleanup profile. Any revision must state the artifact lifetime, preserve already-persisted job snapshots, and include an environment-specific dry-run and recovery review.
