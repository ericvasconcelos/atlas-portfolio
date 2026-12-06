import hashlib
import json
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import AuditEvent, IdempotencyRecord, Instrument, LedgerEntry, OutboxEvent, Portfolio, PortfolioGrant, PriceObservation
from app.security import ActorContext


MONEY_QUANTUM = Decimal("0.01")


class DomainConflict(Exception):
    pass


def decimal_value(value: str | None, field: str, *, optional: bool = False) -> Decimal | None:
    if value is None and optional:
        return None
    try:
        parsed = Decimal(value or "")
    except (InvalidOperation, ValueError):
        raise HTTPException(status_code=422, detail=f"{field} must be a decimal string")
    if not parsed.is_finite():
        raise HTTPException(status_code=422, detail=f"{field} must be finite")
    return parsed


def money(value: Decimal) -> Decimal:
    return value.quantize(MONEY_QUANTUM, rounding=ROUND_HALF_UP)


def request_digest(payload: dict) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def require_portfolio(db: Session, portfolio_id: str, actor: ActorContext, *, lock: bool = False) -> Portfolio:
    query = select(Portfolio).where(
        Portfolio.id == portfolio_id,
        Portfolio.organization_id == actor.organization_id,
        (Portfolio.owner_user_id == actor.user_id)
        | select(PortfolioGrant.id)
        .where(PortfolioGrant.portfolio_id == Portfolio.id, PortfolioGrant.user_id == actor.user_id)
        .exists(),
    )
    if lock:
        query = query.with_for_update()
    portfolio = db.scalar(query)
    if portfolio is None:
        raise HTTPException(status_code=404, detail="Portfolio not found")
    return portfolio


def ledger_entries(db: Session, portfolio_id: str) -> list[LedgerEntry]:
    return list(db.scalars(select(LedgerEntry).where(LedgerEntry.portfolio_id == portfolio_id).order_by(LedgerEntry.sequence)))


def portfolio_cash(db: Session, portfolio_id: str) -> Decimal:
    return db.scalar(select(func.coalesce(func.sum(LedgerEntry.cash_delta), 0)).where(LedgerEntry.portfolio_id == portfolio_id)) or Decimal("0")


def position_state(entries: list[LedgerEntry]) -> dict[str, dict[str, Decimal]]:
    state: dict[str, dict[str, Decimal]] = {}
    for entry in entries:
        if not entry.instrument or entry.kind not in ("purchase", "sale"):
            continue
        position = state.setdefault(entry.instrument, {"quantity": Decimal("0"), "cost": Decimal("0"), "realized": Decimal("0")})
        if entry.kind == "purchase":
            position["quantity"] += entry.quantity or Decimal("0")
            position["cost"] += entry.cost_basis
        else:
            position["quantity"] -= entry.quantity or Decimal("0")
            position["cost"] -= entry.cost_basis
            position["realized"] += entry.realized_pnl
    return {symbol: value for symbol, value in state.items() if value["quantity"] != 0}


def apply_entry(
    db: Session,
    *,
    portfolio: Portfolio,
    actor: ActorContext,
    payload: dict,
    idempotency_key: str,
    source: str = "manual",
    external_key: str | None = None,
) -> tuple[dict, bool]:
    if not idempotency_key or len(idempotency_key) > 180:
        raise HTTPException(status_code=422, detail="A valid idempotency key is required")
    normalized = dict(payload)
    digest = request_digest(normalized)
    operation = f"portfolio-entry:{portfolio.id}"
    prior = db.scalar(
        select(IdempotencyRecord).where(
            IdempotencyRecord.organization_id == actor.organization_id,
            IdempotencyRecord.actor_id == actor.user_id,
            IdempotencyRecord.operation == operation,
            IdempotencyRecord.key == idempotency_key,
        )
    )
    if prior:
        if prior.request_hash != digest:
            raise DomainConflict("Idempotency key was already used with a different request")
        return prior.response, True

    kind = normalized["kind"]
    currency = normalized["currency"]
    if currency != portfolio.base_currency:
        raise HTTPException(status_code=422, detail="Entry currency must match the portfolio currency")
    effective_at = datetime.fromisoformat(normalized["effective_at"]) if normalized.get("effective_at") else datetime.now(timezone.utc)
    if effective_at.tzinfo is None:
        effective_at = effective_at.replace(tzinfo=timezone.utc)

    amount = decimal_value(normalized.get("amount"), "amount", optional=True)
    quantity = decimal_value(normalized.get("quantity"), "quantity", optional=True)
    unit_price = decimal_value(normalized.get("unit_price"), "unit_price", optional=True)
    fees = decimal_value(normalized.get("fees", "0"), "fees") or Decimal("0")
    if fees < 0:
        raise HTTPException(status_code=422, detail="fees cannot be negative")

    cash_delta = Decimal("0")
    cost_basis = Decimal("0")
    realized_pnl = Decimal("0")
    instrument = normalized.get("instrument")
    entries = ledger_entries(db, portfolio.id)
    if entries and effective_at < entries[-1].effective_at:
        raise HTTPException(status_code=409, detail="Retroactive entries require a reviewed correction")

    if kind == "deposit":
        if amount is None or amount <= 0:
            raise HTTPException(status_code=422, detail="Deposit amount must be positive")
        cash_delta = money(amount)
    elif kind == "fee":
        if amount is None or amount <= 0:
            raise HTTPException(status_code=422, detail="Fee amount must be positive")
        cash_delta = -money(amount)
    elif kind in ("purchase", "sale"):
        if not instrument or quantity is None or unit_price is None or quantity <= 0 or unit_price <= 0:
            raise HTTPException(status_code=422, detail="Trades require a positive quantity, price, and instrument")
        asset = db.get(Instrument, instrument)
        if asset is None or not asset.active:
            raise HTTPException(status_code=422, detail="Unknown or inactive instrument")
        if asset.currency != portfolio.base_currency:
            raise HTTPException(status_code=422, detail="Instrument currency must match the portfolio currency")
        quantity = quantity.quantize(Decimal("0.00000001"), rounding=ROUND_HALF_UP)
        unit_price = unit_price.quantize(Decimal("0.00000001"), rounding=ROUND_HALF_UP)
        fee_value = money(fees)
        gross = money(quantity * unit_price)
        current_positions = position_state(entries)
        current = current_positions.get(instrument, {"quantity": Decimal("0"), "cost": Decimal("0"), "realized": Decimal("0")})
        if kind == "purchase":
            cost_basis = gross + fee_value
            cash_delta = -cost_basis
        else:
            if current["quantity"] < quantity:
                raise DomainConflict("Sale quantity exceeds the available position")
            average_cost = current["cost"] / current["quantity"]
            cost_basis = money(average_cost * quantity)
            cash_delta = gross - fee_value
            realized_pnl = cash_delta - cost_basis
    else:
        raise HTTPException(status_code=422, detail="Unsupported ledger entry kind")

    cash_after = portfolio_cash(db, portfolio.id) + cash_delta
    if cash_after < 0:
        raise DomainConflict("Insufficient cash for this entry")

    sequence = (entries[-1].sequence + 1) if entries else 1
    row = LedgerEntry(
        portfolio_id=portfolio.id,
        organization_id=actor.organization_id,
        actor_id=actor.user_id,
        sequence=sequence,
        kind=kind,
        currency=currency,
        cash_delta=money(cash_delta),
        instrument=instrument,
        quantity=quantity,
        unit_price=unit_price,
        fees=money(fees),
        cost_basis=money(cost_basis),
        realized_pnl=money(realized_pnl),
        effective_at=effective_at,
        source=source,
        external_key=external_key,
    )
    db.add(row)
    db.flush()
    portfolio.version += 1
    response = {
        "id": row.id,
        "portfolio_id": portfolio.id,
        "sequence": sequence,
        "kind": kind,
        "currency": currency,
        "cash_delta": str(row.cash_delta),
        "cash_balance": str(money(cash_after)),
        "instrument": instrument,
        "quantity": str(quantity) if quantity is not None else None,
        "unit_price": str(unit_price) if unit_price is not None else None,
        "fees": str(row.fees),
        "cost_basis": str(row.cost_basis),
        "realized_pnl": str(row.realized_pnl),
        "effective_at": effective_at.isoformat(),
        "portfolio_version": portfolio.version,
        "replayed": False,
    }
    db.add(IdempotencyRecord(
        organization_id=actor.organization_id,
        actor_id=actor.user_id,
        operation=operation,
        key=idempotency_key,
        request_hash=digest,
        response=response,
    ))
    db.add(AuditEvent(
        organization_id=actor.organization_id,
        actor_id=actor.user_id,
        portfolio_id=portfolio.id,
        action=f"ledger.{kind}",
        resource_id=row.id,
        details={"currency": currency, "cash_delta": str(row.cash_delta), "source": source},
    ))
    db.add(OutboxEvent(
        event_type="ledger.entry.accepted",
        aggregate_id=portfolio.id,
        payload={"entry_id": row.id, "portfolio_id": portfolio.id, "version": portfolio.version},
    ))
    return response, False


def latest_prices(db: Session, symbols: list[str]) -> dict[str, PriceObservation]:
    if not symbols:
        return {}
    observations = db.scalars(
        select(PriceObservation)
        .where(PriceObservation.instrument.in_(symbols))
        .order_by(PriceObservation.reference_date.desc(), PriceObservation.version.desc())
    )
    result = {}
    for observation in observations:
        result.setdefault(observation.instrument, observation)
    return result
