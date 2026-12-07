"""Bounded cleanup for expired, policy-enrolled report artifacts."""

import logging
from datetime import datetime, timezone

from botocore.exceptions import BotoCoreError, ClientError
from sqlalchemy import select

from app.database import SessionLocal
from app.models import AnalyticsJob
from app.storage import delete_object


DEFAULT_BATCH_SIZE = 100
MAX_BATCH_SIZE = 500
logger = logging.getLogger(__name__)


def cleanup_expired_report_artifacts(
    *,
    now: datetime | None = None,
    batch_size: int = DEFAULT_BATCH_SIZE,
    dry_run: bool = True,
    portfolio_id: str | None = None,
) -> dict[str, int]:
    """Inspect or remove a bounded batch of expired report artifacts.

    The dry-run path only reads the database. Execution locks and rechecks each
    candidate before deleting its object and clearing only the storage key.
    """
    if batch_size < 1 or batch_size > MAX_BATCH_SIZE:
        raise ValueError(f"batch_size must be between 1 and {MAX_BATCH_SIZE}")
    current_time = now or datetime.now(timezone.utc)
    scope = [
        AnalyticsJob.kind == "report",
        AnalyticsJob.status == "completed",
        AnalyticsJob.retention_days.is_not(None),
        AnalyticsJob.expires_at.is_not(None),
        AnalyticsJob.expires_at <= current_time,
        AnalyticsJob.artifact_key.is_not(None),
    ]
    if portfolio_id is not None:
        scope.append(AnalyticsJob.portfolio_id == portfolio_id)
    candidates_found = 0
    cleared = 0
    skipped = 0
    failed = 0

    with SessionLocal.begin() as db:
        candidates = list(db.execute(
            select(AnalyticsJob.id, AnalyticsJob.artifact_key)
            .where(*scope)
            .order_by(AnalyticsJob.expires_at, AnalyticsJob.id)
            .limit(batch_size)
        ))
        candidates_found = len(candidates)
        if dry_run:
            return {"candidates": candidates_found, "cleared": 0, "skipped": 0, "failed": 0}

        for candidate_id, candidate_key in candidates:
            job = db.scalar(
                select(AnalyticsJob)
                .where(AnalyticsJob.id == candidate_id, AnalyticsJob.artifact_key == candidate_key, *scope)
                .with_for_update(skip_locked=True)
            )
            if job is None or not candidate_key:
                skipped += 1
                continue
            try:
                delete_object(candidate_key)
            except (BotoCoreError, ClientError, TimeoutError, ConnectionError):
                logger.warning("Expired report artifact cleanup failed for report_id=%s", candidate_id)
                failed += 1
                continue
            # Keep the frozen manifest, checksum, result, and expiry as replay evidence.
            # A missing object is safe: S3-compatible DELETE is idempotent.
            job.artifact_key = None
            cleared += 1

    return {"candidates": candidates_found, "cleared": cleared, "skipped": skipped, "failed": failed}
