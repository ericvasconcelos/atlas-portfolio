"""Frozen-input portfolio simulations and attempt-gated analytics jobs."""

import hashlib
import json
import logging
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.ledger import money
from app.models import (
    AnalyticsJob,
    Instrument,
    OutboxEvent,
    Portfolio,
    PriceObservation,
    ValuationPosition,
    ValuationRun,
    new_id,
)
from app.valuation import observation_is_fresh, utc_isoformat


SIMULATION_CALCULATION_VERSION = "simulation-v1"
JOB_LEASE = timedelta(minutes=10)
PERCENT_QUANTUM = Decimal("0.00000001")
logger = logging.getLogger(__name__)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class SimulationIdempotencyConflict(Exception):
    """Raised when an idempotency key is reused with different simulation inputs."""


def _decimal_string(value: Decimal | None) -> str | None:
    if value is None:
        return None
    # Invalid, extreme caller inputs must remain compact in the immutable
    # manifest and rejection result instead of expanding millions of zeroes.
    parts = value.as_tuple()
    if abs(parts.exponent) > 1000 or (value and abs(value.adjusted()) > 1000):
        return str(value)
    return format(value, "f")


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


def _eligible_price(
    db: Session,
    *,
    instrument: str,
    valuation_at: datetime,
    knowledge_cutoff: datetime,
) -> PriceObservation | None:
    return db.scalar(
        select(PriceObservation)
        .where(
            PriceObservation.instrument == instrument,
            PriceObservation.reference_date <= valuation_at,
            PriceObservation.created_at <= knowledge_cutoff,
        )
        .order_by(PriceObservation.reference_date.desc(), PriceObservation.version.desc())
        .limit(1)
    )


def _publish_job(db: Session, job: AnalyticsJob) -> None:
    db.add(OutboxEvent(
        event_type="analytics.job.submitted",
        aggregate_id=job.id,
        payload={"job_id": job.id, "attempt_id": job.current_attempt_id},
    ))


def _canonical_json(value: dict | None) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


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
        selected_observation = _eligible_price(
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


def _as_decimal(value: str | None, *, default: Decimal | None = None) -> Decimal | None:
    if value is None:
        return default
    try:
        parsed = Decimal(value)
    except (InvalidOperation, ValueError):
        return default
    return parsed if parsed.is_finite() else default


def _fits_numeric(value: Decimal, *, precision: int = 24, scale: int = 8) -> bool:
    """Return whether a finite Decimal fits NUMERIC(precision, scale)."""
    if not value.is_finite():
        return False
    parts = value.as_tuple()
    digits = list(parts.digits)
    exponent = parts.exponent
    while digits and digits[-1] == 0:
        digits.pop()
        exponent += 1
    if not digits:
        return True
    fractional_digits = max(-exponent, 0)
    integer_digits = max(len(digits) + exponent, 0)
    return fractional_digits <= scale and integer_digits <= precision - scale


def _integer_digits(value: Decimal) -> int:
    parts = value.as_tuple()
    digits = list(parts.digits)
    exponent = parts.exponent
    while digits and digits[-1] == 0:
        digits.pop()
        exponent += 1
    return max(len(digits) + exponent, 0) if digits else 0


def _fractional_digits(value: Decimal) -> int:
    parts = value.as_tuple()
    digits = list(parts.digits)
    exponent = parts.exponent
    while digits and digits[-1] == 0:
        digits.pop()
        exponent += 1
    return max(-exponent, 0) if digits else 0


def _weight_percent(value: Decimal, total: Decimal) -> str:
    if total <= 0:
        return "0.00000000"
    return format((value * Decimal("100") / total).quantize(PERCENT_QUANTUM, rounding=ROUND_HALF_UP), "f")


def calculate_simulation(input_manifest: dict) -> dict:
    """Calculate with enough Decimal precision for the supported NUMERIC ranges."""
    with localcontext() as context:
        context.prec = 80
        return _calculate_simulation(input_manifest)


def _calculate_simulation(input_manifest: dict) -> dict:
    """Return a deterministic hypothetical result without changing the ledger."""
    scenario = input_manifest["scenario"]
    kind = scenario["kind"]
    symbol = scenario["instrument"]
    quantity = _as_decimal(scenario.get("quantity"), default=Decimal("0")) or Decimal("0")
    fee_input = _as_decimal(scenario.get("fees"), default=Decimal("0")) or Decimal("0")
    fee_in_range = _fits_numeric(fee_input)
    fee = money(fee_input) if fee_input.is_finite() and fee_in_range else fee_input
    cash_before = _as_decimal(input_manifest.get("cash"), default=Decimal("0")) or Decimal("0")
    currency = input_manifest["base_currency"]
    positions = input_manifest["positions"]
    current = next((position for position in positions if position["instrument"] == symbol), None)
    current_quantity = _as_decimal(current.get("quantity"), default=Decimal("0")) if current else Decimal("0")
    current_quantity = current_quantity or Decimal("0")
    current_position_value = _as_decimal(current.get("market_value_base"), default=None) if current else Decimal("0")
    selected_price = scenario.get("price_observation")
    unit_price = _as_decimal(selected_price.get("value"), default=None) if selected_price else None

    before_values: dict[str, Decimal] = {}
    complete_positions = True
    for position in positions:
        value = _as_decimal(position.get("market_value_base"), default=None)
        issues = position.get("issues") or []
        if value is None or issues or not _fits_numeric(value):
            complete_positions = False
        else:
            before_values[position["instrument"]] = money(value)
    cash_in_range = _fits_numeric(cash_before)
    position_total_raw = sum(before_values.values(), Decimal("0"))
    position_total_in_range = _fits_numeric(position_total_raw)
    portfolio_value_raw = cash_before + position_total_raw
    portfolio_value_in_range = _fits_numeric(portfolio_value_raw)
    complete_positions = complete_positions and cash_in_range and position_total_in_range and portfolio_value_in_range
    position_total_before = money(position_total_raw) if position_total_in_range else Decimal("0.00")
    portfolio_value_before = money(portfolio_value_raw) if portfolio_value_in_range else Decimal("0.00")

    rule_code: str | None = None
    explanation = "The hypothetical trade passed the supported portfolio rules."
    if kind not in ("purchase", "sale"):
        rule_code, explanation = "unsupported_simulation_kind", "Choose a purchase or sale simulation."
    elif not scenario.get("instrument_active"):
        rule_code, explanation = "instrument_inactive", "Choose an active instrument."
    elif scenario.get("instrument_currency") != currency:
        rule_code, explanation = "instrument_currency_mismatch", "The instrument currency must match the portfolio currency."
    elif quantity <= 0:
        rule_code, explanation = "invalid_quantity", "Quantity must be greater than zero."
    elif fee_input < 0:
        rule_code, explanation = "invalid_fees", "Fees cannot be negative."
    elif not complete_positions or input_manifest.get("valuation_completeness") != "complete":
        rule_code, explanation = "incomplete_valuation", "The frozen valuation has missing or stale inputs. Refresh the valuation before simulating a trade."
    elif selected_price is None or unit_price is None:
        rule_code, explanation = "missing_price", "No eligible price was frozen for this instrument. Refresh the valuation or choose an instrument with a supported price."
    elif unit_price <= 0 or not _fits_numeric(unit_price, precision=24, scale=10):
        rule_code, explanation = "invalid_price", "The frozen price is outside the supported numeric range. Create a fresh valuation."
    elif "stale_price" in scenario.get("price_issues", []):
        rule_code, explanation = "stale_price", "The frozen instrument price is stale. Create a fresh valuation before simulating a trade."
    elif "invalid_price_currency" in scenario.get("price_issues", []):
        rule_code, explanation = "invalid_price_currency", "The frozen price currency does not match the instrument currency."
    elif selected_price.get("currency") != currency:
        rule_code, explanation = "instrument_currency_mismatch", "The price currency must match the portfolio currency."

    precision = scenario.get("quantity_precision")
    if rule_code is None and (not isinstance(precision, int) or precision < 0 or precision > 8):
        rule_code, explanation = "invalid_instrument_precision", "The instrument quantity precision is unsupported."
    if rule_code is None and _integer_digits(quantity) > 16:
        rule_code, explanation = "quantity_out_of_range", "Quantity exceeds the supported numeric range."
    if rule_code is None and _fractional_digits(quantity) > precision:
        rule_code, explanation = "invalid_quantity_precision", f"Quantity supports at most {precision} decimal places for this instrument."
    if rule_code is None and not fee_in_range:
        rule_code, explanation = "fees_out_of_range", "Fees exceed the supported numeric range."

    incomplete_rule_codes = {
        "incomplete_valuation",
        "missing_price",
        "stale_price",
        "invalid_price_currency",
        "invalid_price",
    }
    initial_outcome = "incomplete" if rule_code in incomplete_rule_codes else "rejected" if rule_code else "accepted"
    base_result = {
        "outcome": initial_outcome,
        "rule_code": rule_code,
        "explanation": explanation,
        "currency": currency,
        "instrument": symbol,
        "kind": kind,
        "quantity": _decimal_string(quantity),
        "unit_price": _decimal_string(unit_price),
        "fees": _decimal_string(fee),
        "gross_value": None,
        "cash_before": _decimal_string(money(cash_before)),
        "cash_after": None,
        "quantity_before": _decimal_string(current_quantity),
        "quantity_after": None,
        "position_value_before": _decimal_string(current_position_value),
        "position_value_after": None,
        "portfolio_value_before": _decimal_string(portfolio_value_before) if complete_positions else None,
        "portfolio_value_after": None,
        "concentration_before": {
            name: _weight_percent(value, portfolio_value_before)
            for name, value in sorted(before_values.items())
        } if complete_positions else {},
        "concentration_after": {},
    }
    if rule_code is not None or unit_price is None:
        return base_result

    gross_raw = quantity * unit_price
    gross = money(gross_raw)
    if not _fits_numeric(gross):
        base_result["rule_code"] = "gross_value_out_of_range"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "The hypothetical trade value exceeds the supported numeric range."
        return base_result
    if kind == "purchase" and cash_before < gross + fee:
        base_result["rule_code"] = "insufficient_cash"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "Available cash does not cover the purchase value and explicit fees."
        base_result["gross_value"] = _decimal_string(gross)
        return base_result
    if kind == "sale" and current_quantity < quantity:
        base_result["rule_code"] = "insufficient_quantity"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "The portfolio does not hold enough units for this sale."
        base_result["gross_value"] = _decimal_string(gross)
        return base_result

    cash_after = money(cash_before - gross - fee) if kind == "purchase" else money(cash_before + gross - fee)
    if cash_after < 0:
        base_result["rule_code"] = "sale_proceeds_below_fee"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "Sale proceeds do not cover the explicit fee without making cash negative."
        base_result["gross_value"] = _decimal_string(gross)
        return base_result

    quantity_after = current_quantity + quantity if kind == "purchase" else current_quantity - quantity
    if not _fits_numeric(quantity_after):
        base_result["rule_code"] = "quantity_out_of_range"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "The resulting position quantity exceeds the supported numeric range."
        base_result["gross_value"] = _decimal_string(gross)
        return base_result
    position_value_raw = quantity_after * unit_price
    position_value_after = money(position_value_raw)
    if not _fits_numeric(position_value_after):
        base_result["rule_code"] = "position_value_out_of_range"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "The resulting position value exceeds the supported numeric range."
        base_result["gross_value"] = _decimal_string(gross)
        return base_result
    after_values = dict(before_values)
    if quantity_after == 0:
        after_values.pop(symbol, None)
    else:
        after_values[symbol] = position_value_after
    position_total_after_raw = sum(after_values.values(), Decimal("0"))
    portfolio_value_after_raw = cash_after + position_total_after_raw
    if not _fits_numeric(position_total_after_raw) or not _fits_numeric(portfolio_value_after_raw):
        base_result["rule_code"] = "portfolio_value_out_of_range"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "The resulting portfolio value exceeds the supported numeric range."
        base_result["gross_value"] = _decimal_string(gross)
        return base_result
    position_total_after = money(position_total_after_raw)
    portfolio_value_after = money(portfolio_value_after_raw)
    base_result.update({
        "outcome": "accepted",
        "gross_value": _decimal_string(gross),
        "cash_after": _decimal_string(cash_after),
        "quantity_after": _decimal_string(quantity_after),
        "position_value_after": _decimal_string(position_value_after),
        "portfolio_value_after": _decimal_string(portfolio_value_after),
        "concentration_after": {
            name: _weight_percent(value, portfolio_value_after)
            for name, value in sorted(after_values.items())
        },
    })
    return base_result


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
            from app.reports import report_artifact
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
