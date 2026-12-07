from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.http.dependencies import db_session, get_current_context, require_csrf
from app.modules.identity import ActorContext
from app.modules.portfolios.dashboard import positions_json
from app.modules.portfolios.domain import decimal_value
from app.modules.portfolios.ledger import ledger_entries, record_manual_entry
from app.modules.portfolios.lifecycle import create_portfolio_record, list_accessible_portfolios, require_portfolio
from app.formatting import decimal_string
from app.modules.portfolios.presentation import portfolio_json
from app.modules.portfolios.reconciliation import (
    read_reconciliations,
    record_reconciliation,
    record_reconciliation_adjustment,
)
from app.schemas import CreateEntryRequest, CreatePortfolioRequest, CreateReconciliationRequest


router = APIRouter()


def iso_datetime(value: str | None, field: str, default_now: bool = True) -> datetime:
    if not value and default_now:
        return datetime.now(timezone.utc)
    try:
        result = datetime.fromisoformat((value or "").replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(status_code=422, detail=f"{field} must be an ISO 8601 timestamp")
    if result.tzinfo is None:
        raise HTTPException(status_code=422, detail=f"{field} must include a timezone")
    return result


@router.get("/api/v1/portfolios", tags=["portfolios"])
def list_portfolios(db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    return {"items": [portfolio_json(row) for row in list_accessible_portfolios(db, actor)]}


@router.post("/api/v1/portfolios", status_code=201, tags=["portfolios"], dependencies=[Depends(require_csrf)])
def create_portfolio(body: CreatePortfolioRequest, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    portfolio = create_portfolio_record(db, actor, name=body.name, base_currency=body.base_currency)
    return portfolio_json(portfolio)


@router.get("/api/v1/portfolios/{portfolio_id}", tags=["portfolios"])
def get_portfolio(portfolio_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    return portfolio_json(require_portfolio(db, portfolio_id, actor))


@router.get("/api/v1/portfolios/{portfolio_id}/positions", tags=["positions"])
def get_positions(portfolio_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    portfolio = require_portfolio(db, portfolio_id, actor)
    return positions_json(db, portfolio)


@router.get("/api/v1/portfolios/{portfolio_id}/dashboard", tags=["positions"])
def get_dashboard(portfolio_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    portfolio = require_portfolio(db, portfolio_id, actor)
    return {"portfolio": portfolio_json(portfolio), **positions_json(db, portfolio)}


@router.get("/api/v1/portfolios/{portfolio_id}/entries", tags=["ledger"])
def list_entries(portfolio_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    portfolio = require_portfolio(db, portfolio_id, actor)
    entries = sorted(ledger_entries(db, portfolio.id), key=lambda row: (row.effective_at, row.sequence))
    return {"items": [{
        "id": row.id,
        "sequence": row.sequence,
        "kind": row.kind,
        "currency": row.currency,
        "cash_delta": decimal_string(row.cash_delta),
        "instrument": row.instrument,
        "quantity": decimal_string(row.quantity),
        "unit_price": decimal_string(row.unit_price),
        "fees": decimal_string(row.fees),
        "cost_basis": decimal_string(row.cost_basis),
        "realized_pnl": decimal_string(row.realized_pnl),
        "effective_at": row.effective_at.isoformat(),
        "source": row.source,
        "external_key": row.external_key,
    } for row in entries]}


@router.post("/api/v1/portfolios/{portfolio_id}/entries", tags=["ledger"], dependencies=[Depends(require_csrf)])
def create_entry(
    portfolio_id: str,
    body: CreateEntryRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    if not idempotency_key:
        raise HTTPException(status_code=422, detail="Idempotency-Key header is required")
    response, replayed = record_manual_entry(
        db,
        portfolio_id,
        actor,
        payload=body.model_dump(exclude_none=True),
        idempotency_key=idempotency_key,
    )
    response = dict(response)
    response["replayed"] = replayed
    return JSONResponse(status_code=200 if replayed else 201, content=response)


@router.get("/api/v1/portfolios/{portfolio_id}/reconciliations", tags=["reconciliation"])
def list_reconciliations(portfolio_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    return read_reconciliations(db, portfolio_id, actor)


@router.post("/api/v1/portfolios/{portfolio_id}/reconciliations", status_code=201, tags=["reconciliation"], dependencies=[Depends(require_csrf)])
def create_reconciliation(
    portfolio_id: str,
    body: CreateReconciliationRequest,
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    statement = decimal_value(body.statement_balance, "statement_balance")
    tolerance = decimal_value(body.tolerance, "tolerance")
    if statement is None or statement < 0 or tolerance is None or tolerance < 0:
        raise HTTPException(status_code=422, detail="Balance and tolerance must not be negative")
    as_of = iso_datetime(body.as_of, "as_of")
    return record_reconciliation(
        db, portfolio_id, actor, statement=statement, tolerance=tolerance, as_of=as_of, currency=body.currency
    )


@router.post("/api/v1/portfolios/{portfolio_id}/reconciliations/{reconciliation_id}/adjustments", status_code=201, tags=["reconciliation"], dependencies=[Depends(require_csrf)])
def adjust_reconciliation(
    portfolio_id: str,
    reconciliation_id: str,
    body: dict,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    if set(body) != {"amount"} or not isinstance(body.get("amount"), str):
        raise HTTPException(status_code=422, detail="Adjustment amount must be a JSON decimal string")
    if not idempotency_key:
        raise HTTPException(status_code=422, detail="Idempotency-Key header is required")
    amount = decimal_value(body["amount"], "amount")
    if amount is None or amount <= 0:
        raise HTTPException(status_code=422, detail="Fee adjustment must be positive")
    return record_reconciliation_adjustment(
        db, portfolio_id, reconciliation_id, actor, amount=amount, idempotency_key=idempotency_key
    )
