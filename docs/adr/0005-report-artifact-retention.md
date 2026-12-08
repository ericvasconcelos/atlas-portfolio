# ADR-0005: Retain and clean up scenario report artifacts

- **Date:** 2026-12-07
- **Status:** accepted
- **Deciders:** Atlas project maintainers
- **Related:** [ADR-0004](0004-simulation-scenario-reports.md)

## Context

ADR-0004 defines reproducible, portfolio-authorized scenario reports and includes a nullable `expires_at` field. It does not select a report-artifact lifetime or define physical object cleanup. This decision records the retention behavior that preserves existing data and application behavior.

## Decision

- Retain each report's private JSON artifact for the lifetime of its portfolio. The API continues to require existing portfolio authorization for status and downloads.
- Do not enroll new report jobs in automatic expiry. Keep `REPORT_RETENTION_DAYS` unset so new jobs store no retention snapshot and have `expires_at = null`.
- Keep `REPORT_CLEANUP_ENABLED=false` and do not start the `report-cleanup` Compose profile. No report objects are deleted by the cleanup task under this policy.
- Keep import-file retention independent from report-artifact retention.
- Preserve any already-persisted expiry snapshots and configuration; this decision does not rewrite existing rows or environment settings.

The optional expiry and cleanup implementation remains dormant. Any proposal to enable automatic expiry or physical deletion must amend this ADR, review existing enrolled data and deployment configuration, and obtain an explicit operator rollout decision before changing runtime settings.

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

- Report JSON artifacts remain available until the portfolio is deleted, subject to existing authorization and storage availability.
- Object-storage usage can grow over time; operators must monitor capacity until a future retention decision changes this policy.
- `expires_at` remains nullable in the contract and database. Newly created reports are not marked expired under the current defaults.
- The cleanup CLI and scheduler remain available for isolated tests and a future approved policy, but the current decision does not authorize running them against demo or production data.
- Import files, report manifests, checksums, simulation inputs, and results continue to follow their existing independent retention behavior.

## Review trigger

Revisit this ADR before enabling a non-empty `REPORT_RETENTION_DAYS`, setting `REPORT_CLEANUP_ENABLED=true`, or starting the periodic cleanup profile. Any revision must state the artifact lifetime, preserve already-persisted job snapshots, and include an environment-specific dry-run and recovery review.
