import os

from celery import Celery
from celery.schedules import crontab


celery = Celery(
    "atlas",
    broker=os.getenv("REDIS_URL", "redis://redis:6379/0"),
    backend=os.getenv("REDIS_URL", "redis://redis:6379/0"),
)
celery.conf.update(task_acks_late=True, worker_prefetch_multiplier=1, task_reject_on_worker_lost=True)
configured_retention_days = os.getenv("REPORT_RETENTION_DAYS", "").strip()
try:
    retention_configured = int(configured_retention_days) > 0
except ValueError:
    retention_configured = False
if os.getenv("REPORT_CLEANUP_ENABLED", "false").lower() == "true" and retention_configured:
    celery.conf.beat_schedule = {
        "cleanup-expired-report-artifacts": {
            "task": "app.tasks.cleanup_expired_report_artifacts",
            "schedule": crontab(minute="*/15"),
        },
    }
celery.autodiscover_tasks(["app"])
