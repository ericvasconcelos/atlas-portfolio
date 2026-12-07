"""Versioned, Decimal-only portfolio valuation snapshots."""

import hashlib
import json
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import InvalidInput, NotFound
from app.formatting import as_utc, decimal_string, utc_isoformat
from app.models import (
    AuditEvent,
    FxObservation,
    Instrument,
    LedgerEntry,
    Portfolio,
    PriceObservation,
    ValuationPosition,
    ValuationRun,
)
from app.modules.analytics.domain import PositionCalculation, calculate_position_value
from app.modules.identity import ActorContext
from app.modules.market.domain import MARKET_CALENDAR
from app.modules.market.observations import fx_at, price_at
from app.modules.portfolios.domain import money, position_state
from app.modules.portfolios.lifecycle import require_portfolio
from app.modules.portfolios.presentation import money_string


CALCULATION_VERSION = "valuation-v1"


def _manifest_hash(manifest: dict) -> str:
    canonical = json.dumps(manifest, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _observation_manifest(observation: PriceObservation | FxObservation | None) -> dict | None:
    if observation is None:
        return None
    if isinstance(observation, PriceObservation):
        return {
            "id": observation.id,
            "instrument": observation.instrument,
            "value": decimal_string(observation.price),
            "currency": observation.currency,
            "reference_at": utc_isoformat(observation.reference_date),
            "known_at": utc_isoformat(observation.created_at),
            "version": observation.version,
            "source": observation.source,
            "quality": observation.quality,
        }
    return {
        "id": observation.id,
        "base_currency": observation.base_currency,
        "quote_currency": observation.quote_currency,
        "rate": decimal_string(observation.rate),
        "reference_at": utc_isoformat(observation.reference_date),
        "known_at": utc_isoformat(observation.created_at),
        "version": observation.version,
        "source": observation.source,
        "quality": observation.quality,
    }


def create_valuation_snapshot(
    db: Session,
    *,
    portfolio: Portfolio,
    actor_id: str,
    valuation_at: datetime,
    knowledge_cutoff: datetime,
) -> tuple[ValuationRun, bool]:
    """Persist or replay an immutable snapshot for the supplied inputs.

    The caller owns the transaction and should lock the portfolio row before
    calling this function so the revision and entry set stay consistent with
    concurrent ledger writes. The database's unique portfolio/manifest
    constraint is a backstop; callers that omit the lock may receive an
    IntegrityError if concurrent requests create the same manifest.
    """
    valuation_at_utc = as_utc(valuation_at)
    knowledge_cutoff_utc = as_utc(knowledge_cutoff)
    if valuation_at_utc > knowledge_cutoff_utc:
        raise ValueError("valuation_at cannot be later than knowledge_cutoff")
    if knowledge_cutoff_utc > datetime.now(timezone.utc):
        raise ValueError("Knowledge cutoff cannot be in the future")

    entries = list(
        db.scalars(
            select(LedgerEntry)
            .where(
                LedgerEntry.portfolio_id == portfolio.id,
                LedgerEntry.organization_id == portfolio.organization_id,
                LedgerEntry.effective_at <= valuation_at_utc,
            )
            .order_by(LedgerEntry.effective_at, LedgerEntry.sequence)
        )
    )
    state = position_state(entries)
    entry_ids = [entry.id for entry in entries]
    cash = money(sum((entry.cash_delta for entry in entries), Decimal("0")))

    position_inputs: list[dict] = []
    price_manifest: list[dict] = []
    fx_manifest: list[dict] = []
    coverage: dict[str, list[str]] = {}
    base_total = Decimal("0")
    complete = True

    for symbol in sorted(state):
        instrument = db.get(Instrument, symbol)
        if instrument is None:
            issues = ["missing_instrument"]
            complete = False
            coverage[symbol] = issues
            position_inputs.append({
                "instrument": symbol,
                "quantity": state[symbol]["quantity"],
                "currency": portfolio.base_currency,
                "cost_basis_native": money(state[symbol]["cost"]),
                "price_observation": None,
                "fx_observation": None,
                "calculation": PositionCalculation(None, None, None, tuple(issues)),
            })
            continue

        price_observation = price_at(
            db,
            instrument=symbol,
            valuation_at=valuation_at_utc,
            knowledge_cutoff=knowledge_cutoff_utc,
        )
        if price_observation and price_observation.currency != instrument.currency:
            # A source/currency mismatch is unusable and must not be silently
            # converted using a rate for the instrument's declared currency.
            price_observation = None
            price_issue = "invalid_price_currency"
        else:
            price_issue = ""

        fx_observation = None
        if instrument.currency != portfolio.base_currency and price_observation is not None:
            fx_observation = fx_at(
                db,
                base_currency=instrument.currency,
                quote_currency=portfolio.base_currency,
                valuation_at=valuation_at_utc,
                knowledge_cutoff=knowledge_cutoff_utc,
            )

        calculation = calculate_position_value(
            quantity=state[symbol]["quantity"],
            currency=instrument.currency,
            base_currency=portfolio.base_currency,
            valuation_at=valuation_at_utc,
            price=price_observation.price if price_observation else None,
            price_reference_at=price_observation.reference_date if price_observation else None,
            fx_rate=fx_observation.rate if fx_observation else None,
            fx_reference_at=fx_observation.reference_date if fx_observation else None,
        )
        issues = list(calculation.issues)
        if price_issue:
            issues.append(price_issue)
        if issues:
            complete = False
        else:
            base_total += calculation.market_value_base or Decimal("0")

        coverage[symbol] = issues
        price_item = _observation_manifest(price_observation)
        fx_item = _observation_manifest(fx_observation)
        if price_item:
            price_manifest.append(price_item)
        if fx_item:
            fx_manifest.append(fx_item)
        position_inputs.append({
            "instrument": symbol,
            "quantity": state[symbol]["quantity"],
            "currency": instrument.currency,
            "cost_basis_native": money(state[symbol]["cost"]),
            "price_observation": price_observation,
            "fx_observation": fx_observation,
            "calculation": calculation,
            "issues": issues,
        })

    manifest = {
        "schema_version": "valuation-manifest-v1",
        "portfolio_id": portfolio.id,
        "organization_id": portfolio.organization_id,
        "portfolio_version": portfolio.version,
        "base_currency": portfolio.base_currency,
        "valuation_at": utc_isoformat(valuation_at_utc),
        "knowledge_cutoff": utc_isoformat(knowledge_cutoff_utc),
        "calculation_version": CALCULATION_VERSION,
        "calendar": MARKET_CALENDAR,
        "cash": decimal_string(cash),
        "ledger_entry_ids": entry_ids,
        "price_observations": price_manifest,
        "fx_observations": fx_manifest,
        "coverage": coverage,
    }
    fingerprint = _manifest_hash(manifest)
    existing = db.scalar(
        select(ValuationRun).where(
            ValuationRun.portfolio_id == portfolio.id,
            ValuationRun.manifest_hash == fingerprint,
        )
    )
    if existing is not None:
        return existing, True

    position_total = money(base_total) if complete else None
    run = ValuationRun(
        organization_id=portfolio.organization_id,
        portfolio_id=portfolio.id,
        actor_id=actor_id,
        portfolio_version=portfolio.version,
        valuation_at=valuation_at_utc,
        knowledge_cutoff=knowledge_cutoff_utc,
        base_currency=portfolio.base_currency,
        calculation_version=CALCULATION_VERSION,
        completeness="complete" if complete else "incomplete",
        cash=cash,
        position_value=position_total,
        portfolio_value=money(cash + position_total) if position_total is not None else None,
        manifest_hash=fingerprint,
        manifest=manifest,
        coverage=coverage,
    )
    db.add(run)
    db.flush()

    for position in position_inputs:
        price_observation = position["price_observation"]
        fx_observation = position["fx_observation"]
        calculation = position["calculation"]
        db.add(ValuationPosition(
            valuation_run_id=run.id,
            instrument=position["instrument"],
            quantity=position["quantity"],
            currency=position["currency"],
            cost_basis_native=position["cost_basis_native"],
            price=price_observation.price if price_observation else None,
            market_value_native=calculation.market_value_native,
            price_observation_id=price_observation.id if price_observation else None,
            fx_rate=calculation.fx_rate,
            market_value_base=calculation.market_value_base,
            fx_observation_id=fx_observation.id if fx_observation else None,
            issues=position.get("issues", list(calculation.issues)),
        ))
    db.flush()
    return run, False


def valuation_snapshot_json(db: Session, run: ValuationRun) -> dict:
    """Serialize a stored run without recomputing against newer market data."""
    positions = list(
        db.scalars(
            select(ValuationPosition)
            .where(ValuationPosition.valuation_run_id == run.id)
            .order_by(ValuationPosition.instrument)
        )
    )
    return {
        "id": run.id,
        "portfolio_id": run.portfolio_id,
        "portfolio_version": run.portfolio_version,
        "base_currency": run.base_currency,
        "valuation_at": utc_isoformat(run.valuation_at),
        "knowledge_cutoff": utc_isoformat(run.knowledge_cutoff),
        "calculation_version": run.calculation_version,
        "manifest_hash": run.manifest_hash,
        "manifest": run.manifest,
        "completeness": run.completeness,
        "cash": money_string(run.cash),
        "position_value": money_string(run.position_value),
        "portfolio_value": money_string(run.portfolio_value),
        "coverage": run.coverage,
        "positions": [
            {
                "instrument": row.instrument,
                "quantity": decimal_string(row.quantity),
                "currency": row.currency,
                "cost_basis": money_string(row.cost_basis_native),
                "price": decimal_string(row.price),
                "price_observation_id": row.price_observation_id,
                "price_version": _observation_value(db, row.price_observation_id, "version"),
                "price_source": _observation_value(db, row.price_observation_id, "source"),
                "price_reference_at": _observation_value(db, row.price_observation_id, "reference_date"),
                "market_value_native": money_string(row.market_value_native),
                "fx_rate": decimal_string(row.fx_rate),
                "fx_observation_id": row.fx_observation_id,
                "fx_version": _observation_value(db, row.fx_observation_id, "version", fx=True),
                "fx_source": _observation_value(db, row.fx_observation_id, "source", fx=True),
                "fx_reference_at": _observation_value(db, row.fx_observation_id, "reference_date", fx=True),
                "market_value_base": money_string(row.market_value_base),
                "issues": row.issues,
            }
            for row in positions
        ],
    }


def _observation_value(db: Session, observation_id: str | None, attribute: str, *, fx: bool = False):
    """Read metadata for the exact immutable observation referenced by a snapshot."""
    if observation_id is None:
        return None
    model = FxObservation if fx else PriceObservation
    observation = db.get(model, observation_id)
    if observation is None:
        return None
    value = getattr(observation, attribute)
    if attribute == "reference_date":
        return utc_isoformat(value)
    return value


def create_snapshot_for_portfolio(
    db: Session,
    portfolio_id: str,
    actor: ActorContext,
    *,
    valuation_at: datetime,
    knowledge_cutoff: datetime,
) -> tuple[dict, bool]:
    with db.begin():
        portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
        if valuation_at > knowledge_cutoff:
            raise InvalidInput("valuation_at cannot be later than knowledge_cutoff")
        run, replayed = create_valuation_snapshot(
            db,
            portfolio=portfolio,
            actor_id=actor.user_id,
            valuation_at=valuation_at,
            knowledge_cutoff=knowledge_cutoff,
        )
        db.add(AuditEvent(
            organization_id=actor.organization_id,
            actor_id=actor.user_id,
            portfolio_id=portfolio.id,
            action="valuation.snapshot_created" if not replayed else "valuation.snapshot_reopened",
            resource_id=run.id,
            details={"manifest_hash": run.manifest_hash, "portfolio_version": run.portfolio_version},
        ))
        response = valuation_snapshot_json(db, run)
        response["replayed"] = replayed
    return response, replayed


def read_snapshot(db: Session, portfolio_id: str, valuation_id: str, actor: ActorContext) -> dict:
    portfolio = require_portfolio(db, portfolio_id, actor)
    run = db.scalar(select(ValuationRun).where(
        ValuationRun.id == valuation_id,
        ValuationRun.portfolio_id == portfolio.id,
        ValuationRun.organization_id == actor.organization_id,
    ))
    if run is None:
        raise NotFound("Valuation snapshot not found")
    response = valuation_snapshot_json(db, run)
    response["replayed"] = False
    return response
