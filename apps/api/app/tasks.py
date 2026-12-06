from app.celery_app import celery
from app.imports import process_import_batch


@celery.task(name="app.tasks.process_import_batch", autoretry_for=(ConnectionError,), retry_backoff=True, max_retries=5)
def run_import_batch(batch_id: str):
    return process_import_batch(batch_id)
