import hashlib
import json
import os
import secrets
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from urllib.parse import urlencode

import httpx
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy import func, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import SessionLocal, engine
from app.imports import mapping_digest, parse_csv, process_import_batch, sha256
from app.ledger import (
    DomainConflict,
    apply_entry,
    decimal_value,
    latest_prices,
    ledger_entries,
    money,
    position_state,
    portfolio_cash,
    require_portfolio,
)
from app.models import (
    AuditEvent,
    DbSession,
    IdempotencyRecord,
    ImportBatch,
    ImportRow,
    Instrument,
    LedgerEntry,
    Membership,
    Organization,
    OutboxEvent,
    Portfolio,
    PortfolioGrant,
    PriceObservation,
    Reconciliation,
    ReconciliationAdjustment,
    User,
)
from app.schemas import ConfirmImportRequest, CreateEntryRequest, CreatePortfolioRequest, CreateReconciliationRequest
from app.security import (
    CSRF_COOKIE,
    SESSION_COOKIE,
    ActorContext,
    get_current_context,
    new_session,
    require_csrf,
    token_hash,
)
from app.storage import put_upload


app = FastAPI(title="Atlas Portfolio API", version="1.0.0")
SESSION_MAX_AGE = int(os.getenv("SESSION_HOURS", "8")) * 60 * 60
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"
OIDC_ISSUER = os.getenv("OIDC_ISSUER", "http://localhost:8080/realms/atlas").rstrip("/")
OIDC_INTERNAL_URL = os.getenv("OIDC_INTERNAL_URL", "http://keycloak:8080/realms/atlas").rstrip("/")
OIDC_CLIENT_ID = os.getenv("OIDC_CLIENT_ID", "atlas-web")
OIDC_CLIENT_SECRET = os.getenv("OIDC_CLIENT_SECRET", "atlas-local-secret")
OIDC_CALLBACK = os.getenv("OIDC_CALLBACK", "http://localhost:8000/auth/callback")
WEB_ORIGIN = os.getenv("WEB_ORIGIN", "http://localhost:3000")


def db_session():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def set_session_cookies(response: Response, token: str, csrf: str) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=SESSION_MAX_AGE,
        path="/",
    )
    response.set_cookie(
        CSRF_COOKIE,
        csrf,
        httponly=False,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=SESSION_MAX_AGE,
        path="/",
    )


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


def portfolio_json(portfolio: Portfolio) -> dict:
    return {
        "id": portfolio.id,
        "name": portfolio.name,
        "base_currency": portfolio.base_currency,
        "version": portfolio.version,
        "created_at": portfolio.created_at.isoformat() if portfolio.created_at else None,
    }


def positions_json(db: Session, portfolio: Portfolio) -> dict:
    entries = ledger_entries(db, portfolio.id)
    state = position_state(entries)
    prices = latest_prices(db, list(state))
    positions = []
    complete = True
    market_total = Decimal("0")
    realized = sum((value["realized"] for value in state.values()), Decimal("0"))
    for symbol in sorted(state):
        values = state[symbol]
        price = prices.get(symbol)
        quantity = values["quantity"]
        cost = money(values["cost"])
        if price is None:
            complete = False
            market_value = None
            unrealized = None
            price_info = None
        else:
            market_value = money(quantity * price.price)
            unrealized = money(market_value - cost)
            market_total += market_value
            price_info = {
                "value": str(price.price),
                "currency": price.currency,
                "source": price.source,
                "reference_date": price.reference_date.isoformat(),
                "version": price.version,
                "quality": price.quality,
            }
        positions.append({
            "instrument": symbol,
            "quantity": str(quantity),
            "cost_basis": str(cost),
            "average_cost": str((values["cost"] / quantity).quantize(Decimal("0.00000001"), rounding=ROUND_HALF_UP)) if quantity else "0",
            "realized_pnl": str(money(values["realized"])),
            "price": price_info,
            "market_value": str(market_value) if market_value is not None else None,
            "unrealized_pnl": str(unrealized) if unrealized is not None else None,
        })
    cash = money(portfolio_cash(db, portfolio.id))
    total = money(cash + market_total) if complete else None
    return {
        "portfolio_id": portfolio.id,
        "currency": portfolio.base_currency,
        "portfolio_version": portfolio.version,
        "cash": str(cash),
        "position_value": str(money(market_total)) if complete else None,
        "portfolio_value": str(total) if total is not None else None,
        "realized_pnl": str(money(realized)),
        "completeness": "complete" if complete else "incomplete",
        "positions": positions,
    }


@app.get("/health/ready", tags=["health"])
def readiness():
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except SQLAlchemyError:
        return JSONResponse(status_code=503, content={"status": "unavailable", "database": "unavailable"})
    return {"status": "ready", "database": "connected"}


@app.get("/auth/login", include_in_schema=False)
def oidc_login(response: Response):
    state = secrets.token_urlsafe(32)
    query = urlencode({
        "client_id": OIDC_CLIENT_ID,
        "redirect_uri": OIDC_CALLBACK,
        "response_type": "code",
        "scope": "openid profile email",
        "state": state,
    })
    redirect = RedirectResponse(f"{OIDC_ISSUER}/protocol/openid-connect/auth?{query}")
    redirect.set_cookie("atlas_oidc_state", state, httponly=True, secure=COOKIE_SECURE, samesite="lax", max_age=300, path="/auth")
    return redirect


@app.get("/auth/callback", include_in_schema=False)
def oidc_callback(request: Request, code: str | None = None, state: str | None = None):
    expected_state = request.cookies.get("atlas_oidc_state")
    if not code or not state or not expected_state or not secrets.compare_digest(state, expected_state):
        raise HTTPException(status_code=400, detail="Invalid OIDC callback")
    try:
        token_response = httpx.post(
            f"{OIDC_INTERNAL_URL}/protocol/openid-connect/token",
            data={"grant_type": "authorization_code", "code": code, "redirect_uri": OIDC_CALLBACK, "client_id": OIDC_CLIENT_ID},
            auth=(OIDC_CLIENT_ID, OIDC_CLIENT_SECRET),
            timeout=8,
        )
        token_response.raise_for_status()
        access_token = token_response.json()["access_token"]
        profile_response = httpx.get(
            f"{OIDC_INTERNAL_URL}/protocol/openid-connect/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=8,
        )
        profile_response.raise_for_status()
        profile = profile_response.json()
    except (httpx.HTTPError, KeyError, ValueError):
        raise HTTPException(status_code=401, detail="Identity provider sign-in failed")

    with SessionLocal.begin() as db:
        user = db.scalar(select(User).where(User.oidc_subject == profile.get("sub"), User.active.is_(True)))
        if user is None:
            raise HTTPException(status_code=403, detail="This identity is not a member of an Atlas organization")
        membership = db.scalar(select(Membership).where(Membership.user_id == user.id, Membership.active.is_(True)))
        if membership is None:
            raise HTTPException(status_code=403, detail="This identity has no active organization membership")
        session_token, csrf = new_session(db, user)
        db.add(AuditEvent(
            organization_id=membership.organization_id,
            actor_id=user.id,
            action="identity.login",
            resource_id=user.id,
            details={"provider": "local-oidc"},
        ))
    response = RedirectResponse(WEB_ORIGIN, status_code=303)
    set_session_cookies(response, session_token, csrf)
    response.delete_cookie("atlas_oidc_state", path="/auth")
    return response


@app.post("/auth/logout", include_in_schema=False, dependencies=[Depends(require_csrf)])
def logout(request: Request, response: Response, actor: ActorContext = Depends(get_current_context)):
    token = request.cookies.get(SESSION_COOKIE)
    with SessionLocal.begin() as db:
        session = db.get(DbSession, token_hash(token or ""))
        if session:
            db.delete(session)
        db.add(AuditEvent(organization_id=actor.organization_id, actor_id=actor.user_id, action="identity.logout", resource_id=actor.user_id, details={}))
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.delete_cookie(CSRF_COOKIE, path="/")
    return {"logged_out": True}


@app.get("/api/v1/auth/session", tags=["identity"])
def session_info(request: Request, response: Response):
    csrf = request.cookies.get(CSRF_COOKIE)
    if not csrf:
        csrf = secrets.token_urlsafe(24)
        response.set_cookie(CSRF_COOKIE, csrf, httponly=False, secure=COOKIE_SECURE, samesite="lax", max_age=SESSION_MAX_AGE, path="/")
    try:
        actor = get_current_context(request)
    except HTTPException as error:
        if error.status_code != 401:
            raise
        return {"authenticated": False, "csrf_token": csrf}
    return {
        "authenticated": True,
        "csrf_token": csrf,
        "user": {"id": actor.user_id, "email": actor.email, "display_name": actor.display_name, "role": actor.role},
    }


@app.get("/api/v1/portfolios", tags=["portfolios"])
def list_portfolios(db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    query = select(Portfolio).where(
        Portfolio.organization_id == actor.organization_id,
        (Portfolio.owner_user_id == actor.user_id)
        | select(PortfolioGrant.id)
        .where(PortfolioGrant.portfolio_id == Portfolio.id, PortfolioGrant.user_id == actor.user_id)
        .exists(),
    ).order_by(Portfolio.created_at, Portfolio.id)
    return {"items": [portfolio_json(row) for row in db.scalars(query)]}


@app.post("/api/v1/portfolios", status_code=201, tags=["portfolios"], dependencies=[Depends(require_csrf)])
def create_portfolio(body: CreatePortfolioRequest, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    with db.begin():
        portfolio = Portfolio(
            organization_id=actor.organization_id,
            owner_user_id=actor.user_id,
            name=body.name.strip(),
            base_currency=body.base_currency,
            version=1,
        )
        db.add(portfolio)
        db.flush()
        db.add(PortfolioGrant(portfolio_id=portfolio.id, user_id=actor.user_id, permission="owner"))
        db.add(AuditEvent(organization_id=actor.organization_id, actor_id=actor.user_id, portfolio_id=portfolio.id, action="portfolio.created", resource_id=portfolio.id, details={"currency": portfolio.base_currency}))
        response = portfolio_json(portfolio)
    return response


@app.get("/api/v1/portfolios/{portfolio_id}", tags=["portfolios"])
def get_portfolio(portfolio_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    return portfolio_json(require_portfolio(db, portfolio_id, actor))


@app.get("/api/v1/assets", tags=["market"])
def list_assets(db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    assets = db.scalars(select(Instrument).where(Instrument.active.is_(True)).order_by(Instrument.symbol))
    return {"items": [{"symbol": row.symbol, "name": row.name, "currency": row.currency, "quantity_precision": row.quantity_precision} for row in assets]}


@app.get("/api/v1/portfolios/{portfolio_id}/entries", tags=["ledger"])
def list_entries(portfolio_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    portfolio = require_portfolio(db, portfolio_id, actor)
    entries = ledger_entries(db, portfolio.id)
    return {"items": [{
        "id": row.id,
        "sequence": row.sequence,
        "kind": row.kind,
        "currency": row.currency,
        "cash_delta": str(row.cash_delta),
        "instrument": row.instrument,
        "quantity": str(row.quantity) if row.quantity is not None else None,
        "unit_price": str(row.unit_price) if row.unit_price is not None else None,
        "fees": str(row.fees),
        "cost_basis": str(row.cost_basis),
        "realized_pnl": str(row.realized_pnl),
        "effective_at": row.effective_at.isoformat(),
        "source": row.source,
        "external_key": row.external_key,
    } for row in entries]}


@app.post("/api/v1/portfolios/{portfolio_id}/entries", tags=["ledger"], dependencies=[Depends(require_csrf)])
def create_entry(
    portfolio_id: str,
    body: CreateEntryRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    if not idempotency_key:
        raise HTTPException(status_code=422, detail="Idempotency-Key header is required")
    with db.begin():
        portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
        try:
            response, replayed = apply_entry(
                db,
                portfolio=portfolio,
                actor=actor,
                payload=body.model_dump(exclude_none=True),
                idempotency_key=idempotency_key,
            )
        except DomainConflict as error:
            raise HTTPException(status_code=409, detail=str(error))
    response = dict(response)
    response["replayed"] = replayed
    return JSONResponse(status_code=200 if replayed else 201, content=response)


@app.get("/api/v1/portfolios/{portfolio_id}/positions", tags=["positions"])
def get_positions(portfolio_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    portfolio = require_portfolio(db, portfolio_id, actor)
    return positions_json(db, portfolio)


@app.get("/api/v1/portfolios/{portfolio_id}/dashboard", tags=["positions"])
def get_dashboard(portfolio_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    portfolio = require_portfolio(db, portfolio_id, actor)
    return {"portfolio": portfolio_json(portfolio), **positions_json(db, portfolio)}


@app.post("/api/v1/portfolios/{portfolio_id}/imports", status_code=201, tags=["imports"], dependencies=[Depends(require_csrf)])
async def create_import_preview(
    portfolio_id: str,
    file: UploadFile = File(...),
    mapping_version: str = Form(default="canonical-csv-v1"),
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=415, detail="Upload a CSV file")
    data = await file.read(5 * 1024 * 1024 + 1)
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="CSV file exceeds the 5 MB limit")
    file_hash = sha256(data)
    mapping_hash, headers, rows = parse_csv(data, mapping_version)
    batch_id = os.urandom(16).hex()
    storage_key = f"{actor.organization_id}/{portfolio_id}/{batch_id}/{file_hash}.csv"
    try:
        put_upload(storage_key, data, file.content_type or "text/csv")
    except (BotoCoreError, ClientError, OSError):
        raise HTTPException(status_code=503, detail="Import storage is unavailable")
    with db.begin():
        portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
        batch = ImportBatch(
            id=batch_id,
            organization_id=actor.organization_id,
            portfolio_id=portfolio.id,
            actor_id=actor.user_id,
            file_hash=file_hash,
            mapping_version=mapping_version,
            mapping_hash=mapping_hash,
            base_version=portfolio.version,
            storage_key=storage_key,
            status="preview",
            row_count=len(rows),
        )
        db.add(batch)
        for row in rows:
            db.add(ImportRow(batch_id=batch.id, **row, status="rejected" if row["errors"] else "pending"))
        db.add(AuditEvent(organization_id=actor.organization_id, actor_id=actor.user_id, portfolio_id=portfolio.id, action="import.preview.created", resource_id=batch.id, details={"file_hash": file_hash, "mapping_version": mapping_version, "row_count": len(rows)}))
        response = {
            "id": batch.id,
            "portfolio_id": portfolio.id,
            "file_hash": file_hash,
            "mapping_version": mapping_version,
            "mapping_hash": mapping_hash,
            "base_version": portfolio.version,
            "status": batch.status,
            "row_count": batch.row_count,
            "headers": headers,
            "rows": [{"source_line": row["source_line"], "external_id": row["external_id"], "payload": row["payload"], "errors": row["errors"], "status": "rejected" if row["errors"] else "pending"} for row in rows],
        }
    return response


def import_json(db: Session, batch: ImportBatch) -> dict:
    rows = db.scalars(select(ImportRow).where(ImportRow.batch_id == batch.id).order_by(ImportRow.source_line))
    return {
        "id": batch.id,
        "portfolio_id": batch.portfolio_id,
        "file_hash": batch.file_hash,
        "mapping_version": batch.mapping_version,
        "mapping_hash": batch.mapping_hash,
        "base_version": batch.base_version,
        "status": batch.status,
        "row_count": batch.row_count,
        "rows": [{"id": row.id, "source_line": row.source_line, "external_id": row.external_id, "payload": row.payload, "errors": row.errors, "status": row.status, "ledger_entry_id": row.ledger_entry_id} for row in rows],
    }


@app.get("/api/v1/portfolios/{portfolio_id}/imports/{batch_id}", tags=["imports"])
def get_import(portfolio_id: str, batch_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    require_portfolio(db, portfolio_id, actor)
    batch = db.scalar(select(ImportBatch).where(ImportBatch.id == batch_id, ImportBatch.portfolio_id == portfolio_id, ImportBatch.organization_id == actor.organization_id))
    if batch is None:
        raise HTTPException(status_code=404, detail="Import batch not found")
    return import_json(db, batch)


@app.post("/api/v1/portfolios/{portfolio_id}/imports/{batch_id}/confirm", status_code=202, tags=["imports"], dependencies=[Depends(require_csrf)])
def confirm_import(
    portfolio_id: str,
    batch_id: str,
    body: ConfirmImportRequest,
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    with db.begin():
        portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
        batch = db.scalar(select(ImportBatch).where(
            ImportBatch.id == batch_id,
            ImportBatch.portfolio_id == portfolio_id,
            ImportBatch.organization_id == actor.organization_id,
            ImportBatch.actor_id == actor.user_id,
        ).with_for_update())
        if batch is None:
            raise HTTPException(status_code=404, detail="Import batch not found")
        if (body.file_hash, body.mapping_version, body.mapping_hash, body.base_version) != (batch.file_hash, batch.mapping_version, batch.mapping_hash, batch.base_version):
            raise HTTPException(status_code=409, detail="Preview identity changed; create a new preview")
        if portfolio.version != batch.base_version:
            raise HTTPException(status_code=409, detail="Portfolio changed after preview; create a new preview")
        if batch.status == "preview":
            batch.status = "queued"
            db.add(OutboxEvent(event_type="import.batch.confirmed", aggregate_id=batch.id, payload={"batch_id": batch.id}))
            db.add(AuditEvent(organization_id=actor.organization_id, actor_id=actor.user_id, portfolio_id=portfolio.id, action="import.confirmed", resource_id=batch.id, details={"file_hash": batch.file_hash, "mapping_hash": batch.mapping_hash, "base_version": batch.base_version}))
    return {"id": batch_id, "status": batch.status}


@app.post("/api/v1/portfolios/{portfolio_id}/imports/{batch_id}/resume", status_code=202, tags=["imports"], dependencies=[Depends(require_csrf)])
def resume_import(portfolio_id: str, batch_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    with db.begin():
        require_portfolio(db, portfolio_id, actor, lock=True)
        batch = db.scalar(select(ImportBatch).where(
            ImportBatch.id == batch_id,
            ImportBatch.portfolio_id == portfolio_id,
            ImportBatch.organization_id == actor.organization_id,
            ImportBatch.actor_id == actor.user_id,
        ).with_for_update())
        if batch is None:
            raise HTTPException(status_code=404, detail="Import batch not found")
        if batch.status not in {"queued", "processing"}:
            raise HTTPException(status_code=409, detail="Only a confirmed incomplete import can be resumed")
        batch.status = "queued"
        db.add(OutboxEvent(event_type="import.batch.confirmed", aggregate_id=batch.id, payload={"batch_id": batch.id}))
    return {"id": batch_id, "status": "queued"}


@app.get("/api/v1/portfolios/{portfolio_id}/reconciliations", tags=["reconciliation"])
def list_reconciliations(portfolio_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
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
        "statement_balance": str(row.statement_balance),
        "ledger_balance": str(row.ledger_balance),
        "difference": str(row.difference),
        "tolerance": str(row.tolerance),
        "currency": row.currency,
        "as_of": row.as_of.isoformat(),
        "portfolio_version": row.portfolio_version,
        "adjustment_entry_id": links.get(row.id),
        "created_at": row.created_at.isoformat() if row.created_at else None,
    } for row in records]}


@app.post("/api/v1/portfolios/{portfolio_id}/reconciliations", status_code=201, tags=["reconciliation"], dependencies=[Depends(require_csrf)])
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
    with db.begin():
        portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
        if body.currency != portfolio.base_currency:
            raise HTTPException(status_code=422, detail="Statement currency must match the portfolio currency")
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
            currency=body.currency,
            as_of=as_of,
            portfolio_version=portfolio.version,
        )
        db.add(record)
        db.flush()
        db.add(AuditEvent(organization_id=actor.organization_id, actor_id=actor.user_id, portfolio_id=portfolio.id, action="reconciliation.created", resource_id=record.id, details={"difference": str(difference), "currency": body.currency, "portfolio_version": portfolio.version}))
        response = {
            "id": record.id,
            "statement_balance": str(record.statement_balance),
            "ledger_balance": str(record.ledger_balance),
            "difference": str(record.difference),
            "tolerance": str(record.tolerance),
            "currency": record.currency,
            "as_of": record.as_of.isoformat(),
            "portfolio_version": record.portfolio_version,
            "adjustment_entry_id": None,
        }
    return response


@app.post("/api/v1/portfolios/{portfolio_id}/reconciliations/{reconciliation_id}/adjustments", status_code=201, tags=["reconciliation"], dependencies=[Depends(require_csrf)])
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
    with db.begin():
        portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
        reconciliation = db.scalar(select(Reconciliation).where(
            Reconciliation.id == reconciliation_id,
            Reconciliation.portfolio_id == portfolio_id,
            Reconciliation.organization_id == actor.organization_id,
        ).with_for_update())
        if reconciliation is None:
            raise HTTPException(status_code=404, detail="Reconciliation not found")
        if reconciliation.difference <= reconciliation.tolerance:
            raise HTTPException(status_code=409, detail="This reconciliation does not have an outstanding debit difference")
        if amount > reconciliation.difference:
            raise HTTPException(status_code=422, detail="Fee adjustment cannot exceed the recorded difference")
        existing = db.scalar(select(ReconciliationAdjustment).where(ReconciliationAdjustment.reconciliation_id == reconciliation.id))
        if existing:
            entry = db.get(LedgerEntry, existing.ledger_entry_id)
            response = {"id": entry.id, "cash_delta": str(entry.cash_delta), "reconciliation_id": reconciliation.id, "replayed": True}
        else:
            try:
                result, replayed = apply_entry(
                    db,
                    portfolio=portfolio,
                    actor=actor,
                    payload={"kind": "fee", "currency": reconciliation.currency, "amount": str(amount), "fees": "0"},
                    idempotency_key=idempotency_key,
                    source="reconciliation",
                    external_key=reconciliation.id,
                )
            except DomainConflict as error:
                raise HTTPException(status_code=409, detail=str(error))
            db.add(ReconciliationAdjustment(reconciliation_id=reconciliation.id, ledger_entry_id=result["id"], actor_id=actor.user_id))
            response = {"id": result["id"], "cash_delta": result["cash_delta"], "reconciliation_id": reconciliation.id, "replayed": replayed}
    return response

