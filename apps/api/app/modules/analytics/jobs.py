"""Attempt-gated delivery for asynchronous analytics jobs."""

import hashlib
import json
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.formatting import utc_isoformat
from app.models import AnalyticsJob, OutboxEvent, new_id
from app.modules.simulations.domain import calculate_simulation

JOB_LEASE = timedelta(minutes=10)
logger = logging.getLogger(__name__)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _publish_job(db: Session, job: AnalyticsJob) -> None:
    db.add(OutboxEvent(
        event_type="analytics.job.submitted",
        aggregate_id=job.id,
        payload={"job_id": job.id, "attempt_id": job.current_attempt_id},
    ))

def _canonical_json(value: dict | None) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)

def _claim_job(job_id: str, attempt_id: str) -> dict | None:
    with SessionLocal.begin() as db:
        job = db.scalar(select(AnalyticsJob).where(AnalyticsJob.id == job_id).with_for_update())
        if job is None or job.kind not in {"simulation", "report"} or job.current_attempt_id != attempt_id:
            return None
        if job.status != "queued":
            return None
        job.status = "processing"
        job.attempt_number += 1
        job.lease_until = utcnow() + JOB_LEASE
        return {
            "input_manifest": job.input_manifest,
            "attempt_id": job.current_attempt_id,
            "kind": job.kind,
            "organization_id": job.organization_id,
            "portfolio_id": job.portfolio_id,
        }

def _finish_job(
    job_id: str,
    attempt_id: str,
    *,
    result: dict | None = None,
    failure_code: str | None = None,
    artifact_key: str | None = None,
    artifact_sha256: str | None = None,
) -> dict:
    with SessionLocal.begin() as db:
        job = db.scalar(select(AnalyticsJob).where(AnalyticsJob.id == job_id).with_for_update())
        if job is None:
            return {"status": "missing"}
        if job.current_attempt_id != attempt_id or job.status != "processing":
            return {"status": "stale_attempt"}
        if job.lease_until is None or job.lease_until <= utcnow():
            return {"status": "lease_expired"}
        job.result = result
        job.failure_code = failure_code
        if job.kind == "report" and failure_code is None:
            job.artifact_key = artifact_key
            job.artifact_sha256 = artifact_sha256
            if job.retention_days is not None and job.expires_at is None:
                job.expires_at = utcnow() + timedelta(days=job.retention_days)
        if job.replay_of:
            original = db.get(AnalyticsJob, job.replay_of)
            job.result_matches_replay = bool(
                original is not None
                and original.result is not None
                and result is not None
                and _canonical_json(original.result) == _canonical_json(result)
            )
        job.status = "failed" if failure_code else "completed"
        job.lease_until = None
        return {"status": job.status, "result": result, "failure_code": failure_code}

def process_analytics_job(job_id: str, attempt_id: str) -> dict:
    """Claim and finalize a persisted analytics attempt; stale workers are ignored."""
    claimed = _claim_job(job_id, attempt_id)
    if claimed is None:
        return {"status": "not_claimed"}
    try:
        if claimed["kind"] == "report":
            from app.modules.reports.service import report_artifact
            from app.storage import put_upload

            artifact = report_artifact(claimed["input_manifest"])
            artifact_sha = hashlib.sha256(artifact).hexdigest()
            artifact_key = (
                f"reports/{claimed['organization_id']}/{claimed['portfolio_id']}/"
                f"{job_id}/{attempt_id}.json"
            )
            put_upload(artifact_key, artifact, "application/json")
            result = {
                "manifest_sha256": claimed["input_manifest"]["manifest_sha256"],
                "artifact_sha256": artifact_sha,
                "content_type": "application/json",
                "byte_length": len(artifact),
            }
            return _finish_job(
                job_id,
                attempt_id,
                result=result,
                artifact_key=artifact_key,
                artifact_sha256=artifact_sha,
            )
        result = calculate_simulation(claimed["input_manifest"])
    except Exception as error:
        logger.exception(
            "Analytics job processing failed: job_id=%s attempt_id=%s kind=%s exception_type=%s",
            job_id,
            attempt_id,
            claimed["kind"],
            type(error).__name__,
        )
        failure_code = "report_processing_error" if claimed["kind"] == "report" else "simulation_processing_error"
        return _finish_job(job_id, attempt_id, failure_code=failure_code)
    return _finish_job(job_id, attempt_id, result=result)

def retry_analytics_job(db: Session, job: AnalyticsJob) -> AnalyticsJob:
    """Queue a new attempt only after a failure or an expired processing lease."""
    now = utcnow()
    locked_job = db.scalar(select(AnalyticsJob).where(AnalyticsJob.id == job.id).with_for_update())
    if locked_job is None:
        raise ValueError("Analytics job not found")
    lease_until = locked_job.lease_until
    if lease_until is not None and (lease_until.tzinfo is None or lease_until.utcoffset() is None):
        lease_until = lease_until.replace(tzinfo=timezone.utc)
    expired_lease = locked_job.status == "processing" and lease_until is not None and lease_until <= now
    if locked_job.status != "failed" and not expired_lease:
        raise ValueError("Only failed or expired analytics jobs can be retried")
    locked_job.status = "queued"
    locked_job.current_attempt_id = new_id()
    locked_job.lease_until = None
    locked_job.failure_code = None
    locked_job.result = None
    db.flush()
    _publish_job(db, locked_job)
    return locked_job
