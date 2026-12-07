import hashlib
import json
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.errors import Conflict, InvalidInput
from app.models import AuditEvent, IdempotencyRecord, Instrument, LedgerEntry, OutboxEvent, Portfolio
from app.modules.identity import ActorContext
from app.modules.portfolios.domain import decimal_value, money, position_state, trade_amounts
from app.modules.portfolios.lifecycle import require_portfolio


def request_digest(payload: dict) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def ledger_entries(db: Session, portfolio_id: str) -> list[LedgerEntry]:
    return list(db.scalars(select(LedgerEntry).where(LedgerEntry.portfolio_id == portfolio_id).order_by(LedgerEntry.sequence)))


def portfolio_cash(db: Session, portfolio_id: str) -> Decimal:
    return db.scalar(select(func.coalesce(func.sum(LedgerEntry.cash_delta), 0)).where(LedgerEntry.portfolio_id == portfolio_id)) or Decimal("0")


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
    """Append within a transaction that already holds the portfolio lock."""
    if not idempotency_key or len(idempotency_key) > 180:
        raise InvalidInput("A valid idempotency key is required")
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
            raise Conflict("Idempotency key was already used with a different request")
        return prior.response, True

    kind = normalized["kind"]
    currency = normalized["currency"]
    if currency != portfolio.base_currency:
        raise InvalidInput("Entry currency must match the portfolio currency")
    effective_at = datetime.fromisoformat(normalized["effective_at"]) if normalized.get("effective_at") else datetime.now(timezone.utc)
    if effective_at.tzinfo is None:
        effective_at = effective_at.replace(tzinfo=timezone.utc)

    amount = decimal_value(normalized.get("amount"), "amount", optional=True)
    quantity = decimal_value(normalized.get("quantity"), "quantity", optional=True)
    unit_price = decimal_value(normalized.get("unit_price"), "unit_price", optional=True)
    fees = decimal_value(normalized.get("fees", "0"), "fees") or Decimal("0")
    if fees < 0:
        raise InvalidInput("fees cannot be negative")

    cash_delta = Decimal("0")
    cost_basis = Decimal("0")
    realized_pnl = Decimal("0")
    instrument = normalized.get("instrument")
    entries = ledger_entries(db, portfolio.id)
    if entries and effective_at < entries[-1].effective_at:
        raise Conflict("Retroactive entries require a reviewed correction")

    if kind == "deposit":
        if amount is None or amount <= 0:
            raise InvalidInput("Deposit amount must be positive")
        cash_delta = money(amount)
    elif kind == "fee":
        if amount is None or amount <= 0:
            raise InvalidInput("Fee amount must be positive")
        cash_delta = -money(amount)
    elif kind in ("purchase", "sale"):
        if not instrument or quantity is None or unit_price is None or quantity <= 0 or unit_price <= 0:
            raise InvalidInput("Trades require a positive quantity, price, and instrument")
        asset = db.get(Instrument, instrument)
        if asset is None or not asset.active:
            raise InvalidInput("Unknown or inactive instrument")
        if asset.currency != portfolio.base_currency:
            raise InvalidInput("Instrument currency must match the portfolio currency")
        quantity = quantity.quantize(Decimal("0.00000001"), rounding=ROUND_HALF_UP)
        unit_price = unit_price.quantize(Decimal("0.00000001"), rounding=ROUND_HALF_UP)
        fee_value = money(fees)
        gross = money(quantity * unit_price)
        current_positions = position_state(entries)
        current = current_positions.get(instrument, {"quantity": Decimal("0"), "cost": Decimal("0"), "realized": Decimal("0")})
        cash_delta, cost_basis, realized_pnl = trade_amounts(
            kind, quantity=quantity, gross=gross, fees=fee_value, current=current
        )
    else:
        raise InvalidInput("Unsupported ledger entry kind")

    cash_after = portfolio_cash(db, portfolio.id) + cash_delta
    if cash_after < 0:
        raise Conflict("Insufficient cash for this entry")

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


def record_manual_entry(
    db: Session,
    portfolio_id: str,
    actor: ActorContext,
    *,
    payload: dict,
    idempotency_key: str,
) -> tuple[dict, bool]:
    with db.begin():
        portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
        return apply_entry(db, portfolio=portfolio, actor=actor, payload=payload, idempotency_key=idempotency_key)
