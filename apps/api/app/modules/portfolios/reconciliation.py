from datetime import datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import Conflict, InvalidInput, NotFound
from app.models import AuditEvent, LedgerEntry, Reconciliation, ReconciliationAdjustment
from app.modules.identity import ActorContext
from app.modules.portfolios.domain import money
from app.modules.portfolios.ledger import apply_entry, portfolio_cash
from app.modules.portfolios.lifecycle import require_portfolio
from app.formatting import decimal_string
from app.modules.portfolios.presentation import money_string


def read_reconciliations(db: Session, portfolio_id: str, actor: ActorContext) -> dict:
    require_portfolio(db, portfolio_id, actor)
    records = list(db.scalars(select(Reconciliation).where(
        Reconciliation.portfolio_id == portfolio_id,
        Reconciliation.organization_id == actor.organization_id,
    ).order_by(Reconciliation.created_at, Reconciliation.id)))
    links = {row.reconciliation_id: row.ledger_entry_id for row in db.scalars(
        select(ReconciliationAdjustment).where(ReconciliationAdjustment.reconciliation_id.in_([item.id for item in records]))
    )} if records else {}
    return {"items": [{
        "id": row.id,
        "statement_balance": money_string(row.statement_balance),
        "ledger_balance": money_string(row.ledger_balance),
        "difference": money_string(row.difference),
        "tolerance": money_string(row.tolerance),
        "currency": row.currency,
        "as_of": row.as_of.isoformat(),
        "portfolio_version": row.portfolio_version,
        "adjustment_entry_id": links.get(row.id),
        "created_at": row.created_at.isoformat() if row.created_at else None,
    } for row in records]}


def record_reconciliation(
    db: Session,
    portfolio_id: str,
    actor: ActorContext,
    *,
    statement: Decimal,
    tolerance: Decimal,
    as_of: datetime,
    currency: str,
) -> dict:
    with db.begin():
        portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
        if currency != portfolio.base_currency:
            raise InvalidInput("Statement currency must match the portfolio currency")
        balance = money(portfolio_cash(db, portfolio.id))
        difference = money(balance - statement)
        record = Reconciliation(
            organization_id=actor.organization_id,
            portfolio_id=portfolio.id,
            actor_id=actor.user_id,
            statement_balance=money(statement),
            ledger_balance=balance,
            difference=difference,
            tolerance=money(tolerance),
            currency=currency,
            as_of=as_of,
            portfolio_version=portfolio.version,
        )
        db.add(record)
        db.flush()
        db.add(AuditEvent(organization_id=actor.organization_id, actor_id=actor.user_id, portfolio_id=portfolio.id, action="reconciliation.created", resource_id=record.id, details={"difference": str(difference), "currency": currency, "portfolio_version": portfolio.version}))
        response = {
            "id": record.id,
            "statement_balance": money_string(record.statement_balance),
            "ledger_balance": money_string(record.ledger_balance),
            "difference": money_string(record.difference),
            "tolerance": money_string(record.tolerance),
            "currency": record.currency,
            "as_of": record.as_of.isoformat(),
            "portfolio_version": record.portfolio_version,
            "adjustment_entry_id": None,
        }
    return response


def record_reconciliation_adjustment(
    db: Session,
    portfolio_id: str,
    reconciliation_id: str,
    actor: ActorContext,
    *,
    amount: Decimal,
    idempotency_key: str,
) -> dict:
    with db.begin():
        portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
        reconciliation = db.scalar(select(Reconciliation).where(
            Reconciliation.id == reconciliation_id,
            Reconciliation.portfolio_id == portfolio_id,
            Reconciliation.organization_id == actor.organization_id,
        ).with_for_update())
        if reconciliation is None:
            raise NotFound("Reconciliation not found")
        if reconciliation.difference <= reconciliation.tolerance:
            raise Conflict("This reconciliation does not have an outstanding debit difference")
        if amount > reconciliation.difference:
            raise InvalidInput("Fee adjustment cannot exceed the recorded difference")
        existing = db.scalar(select(ReconciliationAdjustment).where(ReconciliationAdjustment.reconciliation_id == reconciliation.id))
        if existing:
            entry = db.get(LedgerEntry, existing.ledger_entry_id)
            response = {"id": entry.id, "cash_delta": decimal_string(entry.cash_delta), "reconciliation_id": reconciliation.id, "replayed": True}
        else:
            if portfolio.version != reconciliation.portfolio_version:
                raise Conflict("Portfolio changed after this reconciliation; compare balances again")
            result, replayed = apply_entry(
                db,
                portfolio=portfolio,
                actor=actor,
                payload={"kind": "fee", "currency": reconciliation.currency, "amount": str(amount), "fees": "0"},
                idempotency_key=idempotency_key,
                source="reconciliation",
                external_key=reconciliation.id,
            )
            db.add(ReconciliationAdjustment(reconciliation_id=reconciliation.id, ledger_entry_id=result["id"], actor_id=actor.user_id))
            response = {"id": result["id"], "cash_delta": result["cash_delta"], "reconciliation_id": reconciliation.id, "replayed": replayed}
    return response
