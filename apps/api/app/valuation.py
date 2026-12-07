"""Versioned, Decimal-only portfolio valuation snapshots."""

import hashlib
import json
from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ledger import money, position_state
from app.models import (
    FxObservation,
    Instrument,
    LedgerEntry,
    Portfolio,
    PriceObservation,
    ValuationPosition,
    ValuationRun,
)


CALCULATION_VERSION = "valuation-v1"
MARKET_CALENDAR = "synthetic-weekdays-no-holidays-v1"
MAX_FRESHNESS_BUSINESS_DAYS = 2


def decimal_string(value: Decimal | None) -> str | None:
    return format(value, "f") if value is not None else None


def money_string(value: Decimal | None) -> str | None:
    return format(money(value), "f") if value is not None else None


def utc_isoformat(value: datetime) -> str:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("Valuation timestamps must include a timezone")
    return value.astimezone(timezone.utc).isoformat()


def _utc(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("Valuation timestamps must include a timezone")
    return value.astimezone(timezone.utc)


def business_day_age(reference_at: datetime, valuation_at: datetime) -> int:
    """Count synthetic weekdays after the reference date through valuation date."""
    reference_day = _utc(reference_at).date()
    valuation_day = _utc(valuation_at).date()
    if valuation_day < reference_day:
        raise ValueError("Reference time cannot be later than valuation time")

    age = 0
    current = date.fromordinal(reference_day.toordinal() + 1)
    while current <= valuation_day:
        if current.weekday() < 5:
            age += 1
        current = date.fromordinal(current.toordinal() + 1)
    return age


def observation_is_fresh(reference_at: datetime, valuation_at: datetime) -> bool:
    return business_day_age(reference_at, valuation_at) <= MAX_FRESHNESS_BUSINESS_DAYS


@dataclass(frozen=True)
class PositionCalculation:
    market_value_native: Decimal | None
    fx_rate: Decimal | None
    market_value_base: Decimal | None
    issues: tuple[str, ...]


def calculate_position_value(
    *,
    quantity: Decimal,
    currency: str,
    base_currency: str,
    valuation_at: datetime,
    price: Decimal | None,
    price_reference_at: datetime | None,
    fx_rate: Decimal | None,
    fx_reference_at: datetime | None = None,
) -> PositionCalculation:
    """Calculate native/base values while preserving explicit incomplete states.

    FX rates use quote units per one base unit. To convert a USD position into
    BRL, use the USD/BRL rate (BRL per USD).
    """
    if quantity <= 0:
        raise ValueError("Position quantity must be positive")
    if price is not None and price <= 0:
        raise ValueError("Price must be positive")
    if fx_rate is not None and fx_rate <= 0:
        raise ValueError("FX rate must be positive")

    issues: list[str] = []
    if price is None or price_reference_at is None:
        return PositionCalculation(None, None, None, ("missing_price",))

    native_value = money(quantity * price)
    if not observation_is_fresh(price_reference_at, valuation_at):
        issues.append("stale_price")

    if currency == base_currency:
        used_fx_rate = None
        base_value = native_value
    elif fx_rate is None:
        used_fx_rate = None
        base_value = None
        issues.append("missing_fx")
    else:
        used_fx_rate = fx_rate
        base_value = money(native_value * fx_rate)
        if fx_reference_at is None:
            issues.append("missing_fx")
            base_value = None
        elif not observation_is_fresh(fx_reference_at, valuation_at):
            issues.append("stale_fx")
            base_value = None

    return PositionCalculation(
        market_value_native=native_value,
        fx_rate=used_fx_rate,
        market_value_base=base_value,
        issues=tuple(issues),
    )


def _manifest_hash(manifest: dict) -> str:
    canonical = json.dumps(manifest, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _price_observation(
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


def _fx_observation(
    db: Session,
    *,
    base_currency: str,
    quote_currency: str,
    valuation_at: datetime,
    knowledge_cutoff: datetime,
) -> FxObservation | None:
    return db.scalar(
        select(FxObservation)
        .where(
            FxObservation.base_currency == base_currency,
            FxObservation.quote_currency == quote_currency,
            FxObservation.reference_date <= valuation_at,
            FxObservation.created_at <= knowledge_cutoff,
        )
        .order_by(FxObservation.reference_date.desc(), FxObservation.version.desc())
        .limit(1)
    )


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
    valuation_at_utc = _utc(valuation_at)
    knowledge_cutoff_utc = _utc(knowledge_cutoff)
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

        price_observation = _price_observation(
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
            fx_observation = _fx_observation(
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
