import time
from datetime import datetime, timezone

from sqlalchemy import select

from app.celery_app import celery
from app.database import SessionLocal
from app.models import OutboxEvent


def publish_once() -> int:
    with SessionLocal.begin() as db:
        events = list(db.scalars(
            select(OutboxEvent)
            .where(
                OutboxEvent.event_type.in_(("import.batch.confirmed", "analytics.job.submitted")),
                OutboxEvent.published_at.is_(None),
            )
            .order_by(OutboxEvent.created_at, OutboxEvent.id)
            .limit(20)
            .with_for_update(skip_locked=True)
        ))
        for event in events:
            if event.event_type == "import.batch.confirmed":
                task_name = "app.tasks.process_import_batch"
                task_args = [event.payload["batch_id"]]
            else:
                task_name = "app.tasks.process_analytics_job"
                task_args = [event.payload["job_id"], event.payload["attempt_id"]]
            celery.send_task(task_name, args=task_args, task_id=event.id)
            event.published_at = datetime.now(timezone.utc)
        return len(events)


def main():
    while True:
        published = publish_once()
        if not published:
            time.sleep(1)


if __name__ == "__main__":
    main()
