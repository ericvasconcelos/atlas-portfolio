import os

from celery import Celery
from celery.schedules import crontab

from app.modules.reports.service import configured_retention_days


celery = Celery(
    "atlas",
    broker=os.getenv("REDIS_URL", "redis://redis:6379/0"),
    backend=os.getenv("REDIS_URL", "redis://redis:6379/0"),
)
celery.conf.update(task_acks_late=True, worker_prefetch_multiplier=1, task_reject_on_worker_lost=True)


def report_cleanup_beat_schedule(cleanup_enabled: bool, retention_days: int | None) -> dict:
    if not cleanup_enabled:
        return {}
    if retention_days is None:
        raise RuntimeError(
            "REPORT_RETENTION_DAYS must be a positive integer when REPORT_CLEANUP_ENABLED=true"
        )
    return {
        "cleanup-expired-report-artifacts": {
            "task": "app.tasks.cleanup_expired_report_artifacts",
            "schedule": crontab(minute="*/15"),
        },
    }


retention_days = configured_retention_days()
cleanup_enabled = os.getenv("REPORT_CLEANUP_ENABLED", "false").strip().lower() == "true"
cleanup_schedule = report_cleanup_beat_schedule(cleanup_enabled, retention_days)
if cleanup_schedule:
    celery.conf.beat_schedule = {**celery.conf.beat_schedule, **cleanup_schedule}

celery.autodiscover_tasks(["app"])
