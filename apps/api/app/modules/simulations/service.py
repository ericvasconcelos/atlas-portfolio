"""Frozen-input portfolio simulations and attempt-gated analytics jobs."""

import hashlib
import json
from copy import deepcopy
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    AnalyticsJob,
    Instrument,
    Portfolio,
    PriceObservation,
    ValuationPosition,
    ValuationRun,
    new_id,
)
from app.formatting import utc_isoformat
from app.modules.market.domain import observation_is_fresh
from app.modules.market.observations import price_at
from app.modules.analytics.jobs import _publish_job
from app.modules.simulations.domain import _decimal_string


SIMULATION_CALCULATION_VERSION = "simulation-v1"


class SimulationIdempotencyConflict(Exception):
    """Raised when an idempotency key is reused with different simulation inputs."""




def _manifest_hash(payload: dict) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _price_input(db: Session, observation: PriceObservation | None) -> dict | None:
    if observation is None:
        return None
    return {
        "id": observation.id,
        "value": _decimal_string(observation.price),
        "currency": observation.currency,
        "reference_at": utc_isoformat(observation.reference_date),
        "known_at": utc_isoformat(observation.created_at),
        "version": observation.version,
        "source": observation.source,
        "quality": observation.quality,
    }






def submit_simulation(
    db: Session,
    *,
    portfolio: Portfolio,
    actor_id: str,
    idempotency_key: str,
    valuation: ValuationRun,
    kind: str,
    instrument: str,
    quantity: Decimal,
    fees: Decimal,
) -> tuple[AnalyticsJob, bool]:
    """Persist one simulation against a locked portfolio and frozen valuation.

    The caller owns the transaction and must authorize and lock ``portfolio``.
    Prices for a held asset come from its valuation position. For a new
    position, this function selects the latest observation eligible at the
    valuation's reference time and knowledge cutoff, then freezes it into the
    job manifest. The worker never queries market data.
    """
    if not idempotency_key or len(idempotency_key) > 180:
        raise ValueError("A valid idempotency key is required")
    if valuation.portfolio_id != portfolio.id or valuation.organization_id != portfolio.organization_id:
        raise ValueError("Valuation must belong to the requested portfolio")
    if valuation.portfolio_version != portfolio.version:
        raise ValueError("Portfolio changed after the valuation snapshot")
    if quantity.is_finite() is False or fees.is_finite() is False:
        raise ValueError("Simulation decimal inputs must be finite")

    request = {
        "valuation_id": valuation.id,
        "kind": kind,
        "instrument": instrument,
        "quantity": _decimal_string(quantity),
        "fees": _decimal_string(fees),
    }
    request_hash = _manifest_hash(request)
    existing = db.scalar(
        select(AnalyticsJob).where(
            AnalyticsJob.organization_id == portfolio.organization_id,
            AnalyticsJob.portfolio_id == portfolio.id,
            AnalyticsJob.actor_id == actor_id,
            AnalyticsJob.kind == "simulation",
            AnalyticsJob.idempotency_key == idempotency_key,
        )
    )
    if existing is not None:
        if existing.request_hash != request_hash:
            raise SimulationIdempotencyConflict(
                "Idempotency key was already used with different simulation inputs"
            )
        return existing, True

    positions = list(
        db.scalars(
            select(ValuationPosition)
            .where(ValuationPosition.valuation_run_id == valuation.id)
            .order_by(ValuationPosition.instrument)
        )
    )
    frozen_positions: list[dict] = []
    selected_position: ValuationPosition | None = None
    for row in positions:
        asset = db.get(Instrument, row.instrument)
        observation = db.get(PriceObservation, row.price_observation_id) if row.price_observation_id else None
        if row.instrument == instrument:
            selected_position = row
        frozen_positions.append({
            "instrument": row.instrument,
            "quantity": _decimal_string(row.quantity),
            "currency": row.currency,
            "cost_basis": _decimal_string(row.cost_basis_native),
            "price": _decimal_string(row.price),
            "price_observation": _price_input(db, observation),
            "market_value_native": _decimal_string(row.market_value_native),
            "fx_rate": _decimal_string(row.fx_rate),
            "fx_observation_id": row.fx_observation_id,
            "market_value_base": _decimal_string(row.market_value_base),
            "issues": list(row.issues or []),
            "quantity_precision": asset.quantity_precision if asset else None,
            "active": asset.active if asset else False,
        })

    selected_asset = db.get(Instrument, instrument)
    selected_observation = None
    if selected_position is not None and selected_position.price_observation_id:
        selected_observation = db.get(PriceObservation, selected_position.price_observation_id)
    elif selected_asset is not None and selected_asset.active and selected_asset.currency == portfolio.base_currency:
        selected_observation = price_at(
            db,
            instrument=instrument,
            valuation_at=valuation.valuation_at,
            knowledge_cutoff=valuation.knowledge_cutoff,
        )

    selected_issues: list[str] = []
    if selected_asset is None:
        selected_issues.append("unknown_instrument")
    elif not selected_asset.active:
        selected_issues.append("instrument_inactive")
    elif selected_asset.currency != portfolio.base_currency:
        selected_issues.append("instrument_currency_mismatch")
    if selected_observation is None:
        selected_issues.append("missing_price")
    else:
        if selected_observation.currency != (selected_asset.currency if selected_asset else ""):
            selected_issues.append("invalid_price_currency")
        if not observation_is_fresh(selected_observation.reference_date, valuation.valuation_at):
            selected_issues.append("stale_price")

    input_manifest = {
        "schema_version": "simulation-manifest-v1",
        "calculation_version": SIMULATION_CALCULATION_VERSION,
        "portfolio_id": portfolio.id,
        "organization_id": portfolio.organization_id,
        "portfolio_version": valuation.portfolio_version,
        "base_currency": valuation.base_currency,
        "valuation_id": valuation.id,
        "valuation_manifest_hash": valuation.manifest_hash,
        "valuation_at": utc_isoformat(valuation.valuation_at),
        "knowledge_cutoff": utc_isoformat(valuation.knowledge_cutoff),
        "valuation_completeness": valuation.completeness,
        "valuation_coverage": valuation.coverage,
        "cash": _decimal_string(valuation.cash),
        "portfolio_value": _decimal_string(valuation.portfolio_value),
        "positions": frozen_positions,
        "scenario": {
            **request,
            "quantity_precision": selected_asset.quantity_precision if selected_asset else None,
            "instrument_currency": selected_asset.currency if selected_asset else None,
            "instrument_active": selected_asset.active if selected_asset else False,
            "price_observation": _price_input(db, selected_observation),
            "price_issues": selected_issues,
        },
    }
    job = AnalyticsJob(
        organization_id=portfolio.organization_id,
        portfolio_id=portfolio.id,
        actor_id=actor_id,
        kind="simulation",
        idempotency_key=idempotency_key,
        request_hash=request_hash,
        status="queued",
        current_attempt_id=new_id(),
        attempt_number=0,
        input_manifest=input_manifest,
    )
    db.add(job)
    db.flush()
    _publish_job(db, job)
    db.flush()
    return job, False


def replay_simulation_job(
    db: Session,
    *,
    portfolio: Portfolio,
    actor_id: str,
    idempotency_key: str,
    source_job: AnalyticsJob,
) -> tuple[AnalyticsJob, bool]:
    """Queue a fresh run using an existing job's exact persisted manifest."""
    if not idempotency_key or len(idempotency_key) > 180:
        raise ValueError("A valid idempotency key is required")
    if source_job.kind != "simulation" or source_job.portfolio_id != portfolio.id:
        raise ValueError("Simulation replay must use a job in the requested portfolio")
    if source_job.organization_id != portfolio.organization_id:
        raise ValueError("Simulation replay must use a job in the requested organization")
    if source_job.status != "completed" or source_job.result is None:
        raise ValueError("Only a completed simulation can be replayed")

    request = {
        "replay_of": source_job.id,
        "input_manifest_hash": _manifest_hash(source_job.input_manifest),
    }
    request_hash = _manifest_hash(request)
    existing = db.scalar(
        select(AnalyticsJob).where(
            AnalyticsJob.organization_id == portfolio.organization_id,
            AnalyticsJob.portfolio_id == portfolio.id,
            AnalyticsJob.actor_id == actor_id,
            AnalyticsJob.kind == "simulation",
            AnalyticsJob.idempotency_key == idempotency_key,
        )
    )
    if existing is not None:
        if existing.request_hash != request_hash:
            raise SimulationIdempotencyConflict(
                "Idempotency key was already used with different simulation replay inputs"
            )
        return existing, True

    job = AnalyticsJob(
        organization_id=portfolio.organization_id,
        portfolio_id=portfolio.id,
        actor_id=actor_id,
        kind="simulation",
        idempotency_key=idempotency_key,
        request_hash=request_hash,
        status="queued",
        current_attempt_id=new_id(),
        attempt_number=0,
        input_manifest=deepcopy(source_job.input_manifest),
        replay_of=source_job.id,
    )
    db.add(job)
    db.flush()
    _publish_job(db, job)
    db.flush()
    return job, False
















def simulation_job_json(job: AnalyticsJob, *, replayed: bool = False) -> dict:
    """Serialize a job without exposing storage keys or internal actor IDs."""
    return {
        "id": job.id,
        "portfolio_id": job.portfolio_id,
        "kind": job.kind,
        "status": job.status,
        "attempt_number": job.attempt_number,
        "input_manifest": job.input_manifest,
        "result": job.result,
        "failure_code": job.failure_code,
        "replay_of": job.replay_of,
        "result_matches_replay": job.result_matches_replay,
        "created_at": utc_isoformat(job.created_at) if job.created_at else None,
        "updated_at": utc_isoformat(job.updated_at) if job.updated_at else None,
        "replayed": replayed,
    }
