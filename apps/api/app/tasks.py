from app.celery_app import celery
from app.imports import process_import_batch
from app.simulations import process_analytics_job


@celery.task(name="app.tasks.process_import_batch", autoretry_for=(ConnectionError,), retry_backoff=True, max_retries=5)
def run_import_batch(batch_id: str):
    return process_import_batch(batch_id)


@celery.task(name="app.tasks.process_analytics_job")
def run_analytics_job(job_id: str, attempt_id: str):
    return process_analytics_job(job_id, attempt_id)
