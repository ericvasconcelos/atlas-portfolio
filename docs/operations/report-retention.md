# Scenario report retention operations

## Current state

The accepted policy in [ADR-0005](../adr/0005-report-artifact-retention.md) leaves new report jobs unenrolled, so their artifacts have no expiry deadline. Existing jobs with a persisted `expires_at` continue to expire normally. The checked-in defaults are blank and false; Compose environment or shell overrides can change the effective settings. Inspect those settings before treating this policy as active in a deployment. Import-file retention remains a separate policy.

Each report job snapshots its enrollment when created. Expiry is assigned only after the current attempt successfully publishes its private JSON object. The deadline is persisted in UTC and begins at that publication. At `now >= expires_at`, the authorized status API returns `expired` and download returns HTTP 410, whether or not the object has been removed.

The manifest, its checksum, the source simulation, and result remain stored for the lifetime of the portfolio. Regeneration creates a new report ID from the original frozen simulation and does not revise the old report.

## Preview cleanup

Run a bounded read-only preview from the API container:

~~~sh
docker compose exec -T api python -m app.report_cleanup_cli --dry-run --batch-size 100
~~~

The command reports candidate, skipped, and failed counts. It does not contact object storage or change database rows.

## Run one cleanup batch

Do not execute cleanup under the current indefinite-retention policy. If a future approved ADR authorizes cleanup, review a dry-run in the intended environment, then explicitly execute a bounded batch:

~~~sh
docker compose exec -T api python -m app.report_cleanup_cli --execute --batch-size 100
~~~

The command uses each persisted report key, rechecks the job and key under a database row lock, removes the object, and clears the key only after successful or already-absent deletion. A storage failure leaves the reference available for a later retry. The command never selects CSV imports, active reports, simulations, or legacy jobs without policy enrollment.

## Enable periodic cleanup

The current policy does not authorize periodic cleanup. Only after a future ADR approves an expiry duration and cleanup, set `REPORT_RETENTION_DAYS` to that positive integer and set `REPORT_CLEANUP_ENABLED=true` in the environment file. Start the opt-in scheduler profile:

~~~sh
docker compose --profile report-cleanup up -d report-scheduler
~~~

The scheduler runs one bounded batch every 15 minutes. Inspect task outcomes and failures with:

~~~sh
docker compose logs --tail=100 report-scheduler worker
~~~

Repeat the one-off dry-run or explicit execution after a temporary storage failure. Object deletion is idempotent. The authorized report-status API continues to expose its frozen manifest and checksum after the artifact key has been cleared.

## Orphaned attempts

An object written by a stale attempt before it loses publication eligibility may have no database reference. This routine does not guess such keys or delete them. Track orphan-object accounting separately until a safe inventory and reconciliation process is defined.

## Isolated verification

Use a dedicated Compose project and its `storage-test` SeaweedFS service for cleanup tests. Do not point verification at the persistent demo bucket. The retention integration test writes fictional report and CSV objects, previews candidates, removes only the expired report object, and confirms the authorized manifest remains readable.
