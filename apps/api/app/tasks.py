import os

from app.celery_app import celery
from app.modules.imports.service import process_import_batch
from app.modules.reports.cleanup import DEFAULT_BATCH_SIZE, cleanup_expired_report_artifacts
from app.modules.reports.service import configured_retention_days
from app.modules.analytics.jobs import process_analytics_job


@celery.task(name="app.tasks.process_import_batch", autoretry_for=(ConnectionError,), retry_backoff=True, max_retries=5)
def run_import_batch(batch_id: str):
    return process_import_batch(batch_id)


@celery.task(name="app.tasks.process_analytics_job")
def run_analytics_job(job_id: str, attempt_id: str):
    return process_analytics_job(job_id, attempt_id)


@celery.task(name="app.tasks.cleanup_expired_report_artifacts")
def run_expired_report_cleanup():
    if os.getenv("REPORT_CLEANUP_ENABLED", "false").lower() != "true" or configured_retention_days() is None:
        return {"candidates": 0, "cleared": 0, "skipped": 0, "failed": 0}
    return cleanup_expired_report_artifacts(batch_size=DEFAULT_BATCH_SIZE, dry_run=False)
