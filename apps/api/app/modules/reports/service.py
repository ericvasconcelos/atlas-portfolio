"""Reproducible, portfolio-scoped reports for frozen simulation jobs."""

import hashlib
import json
import os
from copy import deepcopy
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AnalyticsJob, OutboxEvent, Portfolio, new_id
from app.formatting import utc_isoformat


REPORT_CALCULATION_VERSION = "simulation-scenario-report-v1"
REPORT_SCHEMA_VERSION = "scenario-report-manifest-v1"


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def configured_retention_days() -> int | None:
    """Return the approved retention duration, or None while retention is disabled."""
    configured = os.getenv("REPORT_RETENTION_DAYS", "").strip()
    if not configured:
        return None
    try:
        days = int(configured)
    except ValueError as error:
        raise RuntimeError("REPORT_RETENTION_DAYS must be a positive integer") from error
    if days < 1:
        raise RuntimeError("REPORT_RETENTION_DAYS must be a positive integer")
    return days


class ReportIdempotencyConflict(Exception):
    """Raised when a report idempotency key is reused for different inputs."""


def _canonical_bytes(value: dict) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")


def manifest_sha256(value: dict) -> str:
    return hashlib.sha256(_canonical_bytes(value)).hexdigest()


def _observation_sources(input_manifest: dict) -> dict[str, list[dict]]:
    prices: dict[str, dict] = {}
    fx_ids: set[str] = set()
    for position in input_manifest.get("positions", []):
        observation = position.get("price_observation")
        if observation and observation.get("id"):
            prices[observation["id"]] = observation
        fx_id = position.get("fx_observation_id")
        if fx_id:
            fx_ids.add(fx_id)
    scenario_observation = input_manifest.get("scenario", {}).get("price_observation")
    if scenario_observation and scenario_observation.get("id"):
        prices[scenario_observation["id"]] = scenario_observation
    return {
        "prices": [prices[key] for key in sorted(prices)],
        "fx_observation_ids": sorted(fx_ids),
    }


def _data_gaps(input_manifest: dict, result: dict) -> list[str]:
    gaps = set()
    for instrument, issues in (input_manifest.get("valuation_coverage") or {}).items():
        gaps.update(f"{instrument}:{issue}" for issue in issues)
    scenario = input_manifest.get("scenario") or {}
    gaps.update(f"{scenario.get('instrument', 'scenario')}:{issue}" for issue in scenario.get("price_issues", []))
    if result.get("outcome") == "incomplete" and result.get("rule_code"):
        gaps.add(result["rule_code"])
    return sorted(gaps)


def build_report_manifest(simulation_job: AnalyticsJob) -> dict:
    simulation_input = deepcopy(simulation_job.input_manifest)
    simulation_result = deepcopy(simulation_job.result)
    if simulation_result is None:
        raise ValueError("A completed simulation result is required")

    source_manifest_hash = manifest_sha256(simulation_input)
    manifest = {
        "schema_version": REPORT_SCHEMA_VERSION,
        "calculation_version": REPORT_CALCULATION_VERSION,
        "source_calculation_version": simulation_input.get("calculation_version"),
        "portfolio_id": simulation_job.portfolio_id,
        "organization_id": simulation_job.organization_id,
        "portfolio_revision": simulation_input.get("portfolio_version"),
        "period": {
            "type": "valuation_instant",
            "as_of": simulation_input.get("valuation_at"),
            "knowledge_cutoff": simulation_input.get("knowledge_cutoff"),
        },
        "source_simulation_id": simulation_job.id,
        "source_simulation_manifest_sha256": source_manifest_hash,
        "sources": _observation_sources(simulation_input),
        "assumptions": [
            "This report describes one hypothetical trade and does not represent actual portfolio performance.",
            "The reporting period is the single valuation instant recorded in this manifest.",
            "Only the explicit fee input is included; no fee schedule is assumed.",
            "Portfolio revision, cash, and positions are frozen from the source simulation manifest.",
        ],
        "data_gaps": _data_gaps(simulation_input, simulation_result),
        "simulation_input_manifest": simulation_input,
        "scenario": simulation_input.get("scenario"),
        "simulation_result": simulation_result,
    }
    return {"manifest": manifest, "manifest_sha256": manifest_sha256(manifest)}


def create_report_job(
    db: Session,
    *,
    portfolio: Portfolio,
    actor_id: str,
    idempotency_key: str,
    simulation_job: AnalyticsJob,
) -> tuple[AnalyticsJob, bool]:
    if not idempotency_key or len(idempotency_key) > 180:
        raise ValueError("A valid idempotency key is required")
    if simulation_job.kind != "simulation" or simulation_job.portfolio_id != portfolio.id:
        raise ValueError("The source simulation must belong to the requested portfolio")
    if simulation_job.organization_id != portfolio.organization_id:
        raise ValueError("The source simulation must belong to the requested organization")
    if simulation_job.status != "completed" or simulation_job.result is None:
        raise ValueError("Only a completed simulation can generate a report")

    request = {
        "source_simulation_id": simulation_job.id,
        "source_manifest_sha256": manifest_sha256(simulation_job.input_manifest),
    }
    request_hash = manifest_sha256(request)
    existing = db.scalar(select(AnalyticsJob).where(
        AnalyticsJob.organization_id == portfolio.organization_id,
        AnalyticsJob.portfolio_id == portfolio.id,
        AnalyticsJob.actor_id == actor_id,
        AnalyticsJob.kind == "report",
        AnalyticsJob.idempotency_key == idempotency_key,
    ))
    if existing is not None:
        if existing.request_hash != request_hash:
            raise ReportIdempotencyConflict("Idempotency key was already used for different report inputs")
        return existing, True

    input_manifest = build_report_manifest(simulation_job)
    job = AnalyticsJob(
        organization_id=portfolio.organization_id,
        portfolio_id=portfolio.id,
        actor_id=actor_id,
        kind="report",
        idempotency_key=idempotency_key,
        request_hash=request_hash,
        status="queued",
        current_attempt_id=new_id(),
        attempt_number=0,
        input_manifest=input_manifest,
        retention_days=configured_retention_days(),
    )
    db.add(job)
    db.flush()
    db.add(OutboxEvent(
        event_type="analytics.job.submitted",
        aggregate_id=job.id,
        payload={"job_id": job.id, "attempt_id": job.current_attempt_id},
    ))
    db.flush()
    return job, False


def report_artifact(job_manifest: dict) -> bytes:
    """Render the immutable report bytes; identical manifests produce identical bytes."""
    payload = {
        "report_type": "simulation_scenario",
        "manifest": job_manifest["manifest"],
        "manifest_sha256": job_manifest["manifest_sha256"],
    }
    return _canonical_bytes(payload)


def report_job_json(job: AnalyticsJob, *, replayed: bool = False, now: datetime | None = None) -> dict:
    status = job.status
    current_time = now or utcnow()
    if job.expires_at is not None and job.expires_at <= current_time:
        status = "expired"
    return {
        "id": job.id,
        "portfolio_id": job.portfolio_id,
        "kind": "report",
        "status": status,
        "attempt_number": job.attempt_number,
        "input_manifest": job.input_manifest,
        "result": job.result,
        "failure_code": job.failure_code,
        "artifact_sha256": job.artifact_sha256,
        "expires_at": utc_isoformat(job.expires_at) if job.expires_at else None,
        "created_at": utc_isoformat(job.created_at) if job.created_at else None,
        "updated_at": utc_isoformat(job.updated_at) if job.updated_at else None,
        "replayed": replayed,
    }
