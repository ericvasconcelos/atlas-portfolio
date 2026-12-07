import hashlib
import os
import secrets
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from urllib.parse import urlencode

import httpx
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy import func, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import SessionLocal, engine
from app.imports import mapping_digest, parse_csv, process_import_batch, sha256
from app.attribution import calculate_attribution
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
    AnalyticsJob,
    DbSession,
    FxObservation,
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
    ValuationRun,
)
from app.schemas import ConfirmImportRequest, CreateEntryRequest, CreatePortfolioRequest, CreateReconciliationRequest, CreateReportRequest, CreateSimulationRequest, CreateValuationRequest
from app.security import (
    CSRF_COOKIE,
    SESSION_COOKIE,
    ActorContext,
    get_current_context,
    new_session,
    require_csrf,
    token_hash,
)
from app.storage import get_object_bytes, put_upload
from app.valuation import create_valuation_snapshot, observation_is_fresh, valuation_snapshot_json
from app.simulations import (
    SimulationIdempotencyConflict,
    replay_simulation_job,
    retry_analytics_job,
    simulation_job_json,
    submit_simulation,
)
from app.reports import ReportIdempotencyConflict, create_report_job, report_job_json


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


def decimal_string(value: Decimal | None) -> str | None:
    return format(value, "f") if value is not None else None


def money_string(value: Decimal | None) -> str | None:
    return format(money(value), "f") if value is not None else None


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
    valuation_at = dashboard_valuation_time()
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
            fresh = price.reference_date <= valuation_at and observation_is_fresh(price.reference_date, valuation_at)
            if not fresh:
                complete = False
            price_info = {
                "value": decimal_string(price.price),
                "currency": price.currency,
                "source": price.source,
                "reference_date": price.reference_date.isoformat(),
                "version": price.version,
                "quality": price.quality,
                "freshness": "fresh" if fresh else "stale",
            }
        positions.append({
            "instrument": symbol,
            "quantity": decimal_string(quantity),
            "cost_basis": money_string(cost),
            "average_cost": decimal_string((values["cost"] / quantity).quantize(Decimal("0.00000001"), rounding=ROUND_HALF_UP)) if quantity else "0",
            "realized_pnl": money_string(values["realized"]),
            "price": price_info,
            "market_value": money_string(market_value),
            "unrealized_pnl": money_string(unrealized),
        })
    cash = money(portfolio_cash(db, portfolio.id))
    total = money(cash + market_total) if complete else None
    return {
        "portfolio_id": portfolio.id,
        "currency": portfolio.base_currency,
        "portfolio_version": portfolio.version,
        "cash": money_string(cash),
        "position_value": money_string(market_total) if complete else None,
        "portfolio_value": money_string(total),
        "realized_pnl": money_string(realized),
        "completeness": "complete" if complete else "incomplete",
        "positions": positions,
    }


def dashboard_valuation_time() -> datetime:
    """Use current UTC time, with an optional fixed clock for reproducible demo checks."""
    configured = os.getenv("ATLAS_DASHBOARD_AS_OF")
    if not configured:
        return datetime.now(timezone.utc)
    try:
        value = datetime.fromisoformat(configured.replace("Z", "+00:00"))
    except ValueError as error:
        raise RuntimeError("ATLAS_DASHBOARD_AS_OF must be an ISO 8601 timestamp") from error
    if value.tzinfo is None or value.utcoffset() is None:
        raise RuntimeError("ATLAS_DASHBOARD_AS_OF must include a timezone")
    return value.astimezone(timezone.utc)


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


@app.post(
    "/api/v1/portfolios/{portfolio_id}/valuations",
    tags=["valuations"],
    dependencies=[Depends(require_csrf)],
)
def create_portfolio_valuation(
    portfolio_id: str,
    body: CreateValuationRequest,
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    try:
        with db.begin():
            portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
            if body.valuation_at > body.knowledge_cutoff:
                raise HTTPException(status_code=422, detail="valuation_at cannot be later than knowledge_cutoff")
            run, replayed = create_valuation_snapshot(
                db,
                portfolio=portfolio,
                actor_id=actor.user_id,
                valuation_at=body.valuation_at,
                knowledge_cutoff=body.knowledge_cutoff,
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
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error))
    return JSONResponse(status_code=200 if replayed else 201, content=response)


@app.get("/api/v1/portfolios/{portfolio_id}/valuations/{valuation_id}", tags=["valuations"])
def get_portfolio_valuation(
    portfolio_id: str,
    valuation_id: str,
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    portfolio = require_portfolio(db, portfolio_id, actor)
    run = db.scalar(select(ValuationRun).where(
        ValuationRun.id == valuation_id,
        ValuationRun.portfolio_id == portfolio.id,
        ValuationRun.organization_id == actor.organization_id,
    ))
    if run is None:
        raise HTTPException(status_code=404, detail="Valuation snapshot not found")
    response = valuation_snapshot_json(db, run)
    response["replayed"] = False
    return response


@app.post(
    "/api/v1/portfolios/{portfolio_id}/simulations",
    tags=["analytics"],
    dependencies=[Depends(require_csrf)],
)
def create_portfolio_simulation(
    portfolio_id: str,
    body: CreateSimulationRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    if not idempotency_key:
        raise HTTPException(status_code=422, detail="Idempotency-Key header is required")
    quantity = decimal_value(body.quantity, "quantity")
    fees = decimal_value(body.fees, "fees")
    assert quantity is not None and fees is not None
    try:
        with db.begin():
            portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
            valuation = db.scalar(select(ValuationRun).where(
                ValuationRun.id == body.valuation_id,
                ValuationRun.portfolio_id == portfolio.id,
                ValuationRun.organization_id == actor.organization_id,
            ))
            if valuation is None:
                raise HTTPException(status_code=404, detail="Valuation snapshot not found")
            if valuation.portfolio_version != portfolio.version:
                raise HTTPException(status_code=409, detail="Portfolio changed after the valuation snapshot")
            job, replayed = submit_simulation(
                db,
                portfolio=portfolio,
                actor_id=actor.user_id,
                idempotency_key=idempotency_key,
                valuation=valuation,
                kind=body.kind,
                instrument=body.instrument,
                quantity=quantity,
                fees=fees,
            )
            db.add(AuditEvent(
                organization_id=actor.organization_id,
                actor_id=actor.user_id,
                portfolio_id=portfolio.id,
                action="analytics.simulation_replayed" if replayed else "analytics.simulation_submitted",
                resource_id=job.id,
                details={"valuation_id": valuation.id, "kind": body.kind, "instrument": body.instrument},
            ))
            response = simulation_job_json(job, replayed=replayed)
    except SimulationIdempotencyConflict as error:
        raise HTTPException(status_code=409, detail=str(error))
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error))
    return JSONResponse(status_code=200 if replayed else 202, content=response)


@app.get("/api/v1/portfolios/{portfolio_id}/simulations/{job_id}", tags=["analytics"])
def get_portfolio_simulation(
    portfolio_id: str,
    job_id: str,
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    portfolio = require_portfolio(db, portfolio_id, actor)
    job = db.scalar(select(AnalyticsJob).where(
        AnalyticsJob.id == job_id,
        AnalyticsJob.kind == "simulation",
        AnalyticsJob.portfolio_id == portfolio.id,
        AnalyticsJob.organization_id == actor.organization_id,
    ))
    if job is None:
        raise HTTPException(status_code=404, detail="Simulation job not found")
    return simulation_job_json(job)


@app.post(
    "/api/v1/portfolios/{portfolio_id}/simulations/{job_id}",
    tags=["analytics"],
    dependencies=[Depends(require_csrf)],
)
def replay_portfolio_simulation(
    portfolio_id: str,
    job_id: str,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    if not idempotency_key:
        raise HTTPException(status_code=422, detail="Idempotency-Key header is required")
    try:
        with db.begin():
            portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
            source_job = db.scalar(select(AnalyticsJob).where(
                AnalyticsJob.id == job_id,
                AnalyticsJob.kind == "simulation",
                AnalyticsJob.portfolio_id == portfolio.id,
                AnalyticsJob.organization_id == actor.organization_id,
            ))
            if source_job is None:
                raise HTTPException(status_code=404, detail="Simulation job not found")
            job, replayed = replay_simulation_job(
                db,
                portfolio=portfolio,
                actor_id=actor.user_id,
                idempotency_key=idempotency_key,
                source_job=source_job,
            )
            db.add(AuditEvent(
                organization_id=actor.organization_id,
                actor_id=actor.user_id,
                portfolio_id=portfolio.id,
                action="analytics.simulation_replay_requested",
                resource_id=job.id,
                details={"source_job_id": source_job.id},
            ))
            response = simulation_job_json(job, replayed=replayed)
    except SimulationIdempotencyConflict as error:
        raise HTTPException(status_code=409, detail=str(error))
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error))
    return JSONResponse(status_code=200 if replayed else 202, content=response)


@app.post(
    "/api/v1/portfolios/{portfolio_id}/reports",
    tags=["reports"],
    dependencies=[Depends(require_csrf)],
)
def create_portfolio_report(
    portfolio_id: str,
    body: CreateReportRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    if not idempotency_key:
        raise HTTPException(status_code=422, detail="Idempotency-Key header is required")
    try:
        with db.begin():
            portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
            simulation_job = db.scalar(select(AnalyticsJob).where(
                AnalyticsJob.id == body.simulation_job_id,
                AnalyticsJob.kind == "simulation",
                AnalyticsJob.portfolio_id == portfolio.id,
                AnalyticsJob.organization_id == actor.organization_id,
            ))
            if simulation_job is None:
                raise HTTPException(status_code=404, detail="Simulation job not found")
            job, replayed = create_report_job(
                db,
                portfolio=portfolio,
                actor_id=actor.user_id,
                idempotency_key=idempotency_key,
                simulation_job=simulation_job,
            )
            db.add(AuditEvent(
                organization_id=actor.organization_id,
                actor_id=actor.user_id,
                portfolio_id=portfolio.id,
                action="report.replayed" if replayed else "report.submitted",
                resource_id=job.id,
                details={"source_simulation_id": simulation_job.id},
            ))
            response = report_job_json(job, replayed=replayed)
    except ReportIdempotencyConflict as error:
        raise HTTPException(status_code=409, detail=str(error))
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error))
    return JSONResponse(status_code=200 if replayed else 202, content=response)


@app.get("/api/v1/portfolios/{portfolio_id}/reports/{report_id}", tags=["reports"])
def get_portfolio_report(
    portfolio_id: str,
    report_id: str,
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    portfolio = require_portfolio(db, portfolio_id, actor)
    job = db.scalar(select(AnalyticsJob).where(
        AnalyticsJob.id == report_id,
        AnalyticsJob.kind == "report",
        AnalyticsJob.portfolio_id == portfolio.id,
        AnalyticsJob.organization_id == actor.organization_id,
    ))
    if job is None:
        raise HTTPException(status_code=404, detail="Report not found")
    return report_job_json(job)


@app.get("/api/v1/portfolios/{portfolio_id}/reports/{report_id}/download", tags=["reports"])
def download_portfolio_report(
    portfolio_id: str,
    report_id: str,
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    portfolio = require_portfolio(db, portfolio_id, actor)
    job = db.scalar(select(AnalyticsJob).where(
        AnalyticsJob.id == report_id,
        AnalyticsJob.kind == "report",
        AnalyticsJob.portfolio_id == portfolio.id,
        AnalyticsJob.organization_id == actor.organization_id,
    ).with_for_update())
    if job is None:
        raise HTTPException(status_code=404, detail="Report not found")
    job_status = report_job_json(job)["status"]
    if job_status == "expired":
        raise HTTPException(status_code=410, detail="Report has expired")
    if job_status != "completed" or not job.artifact_key or not job.artifact_sha256:
        raise HTTPException(status_code=409, detail="Report is not ready for download")
    try:
        artifact = get_object_bytes(job.artifact_key)
    except (BotoCoreError, ClientError):
        raise HTTPException(status_code=503, detail="Report artifact is temporarily unavailable")
    if hashlib.sha256(artifact).hexdigest() != job.artifact_sha256:
        raise HTTPException(status_code=503, detail="Report artifact integrity check failed")
    return Response(
        content=artifact,
        media_type="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="atlas-scenario-report-{job.id}.json"',
            "Cache-Control": "no-store",
        },
    )


@app.post(
    "/api/v1/portfolios/{portfolio_id}/reports/{report_id}/retry",
    tags=["reports"],
    dependencies=[Depends(require_csrf)],
)
def retry_portfolio_report(
    portfolio_id: str,
    report_id: str,
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    try:
        with db.begin():
            portfolio = require_portfolio(db, portfolio_id, actor, lock=True)
            job = db.scalar(select(AnalyticsJob).where(
                AnalyticsJob.id == report_id,
                AnalyticsJob.kind == "report",
                AnalyticsJob.portfolio_id == portfolio.id,
                AnalyticsJob.organization_id == actor.organization_id,
            ).with_for_update())
            if job is None:
                raise HTTPException(status_code=404, detail="Report not found")
            retry_analytics_job(db, job)
            db.add(AuditEvent(
                organization_id=actor.organization_id,
                actor_id=actor.user_id,
                portfolio_id=portfolio.id,
                action="report.retry_requested",
                resource_id=job.id,
                details={"attempt_id": job.current_attempt_id},
            ))
            response = report_job_json(job)
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error))
    return JSONResponse(status_code=202, content=response)


def synthetic_observation_json(observation: PriceObservation | FxObservation) -> dict:
    common = {
        "id": observation.id,
        "version": observation.version,
        "reference_at": utc_isoformat(observation.reference_date),
        "known_at": utc_isoformat(observation.created_at),
        "source": observation.source,
    }
    if isinstance(observation, PriceObservation):
        return {**common, "value": decimal_string(observation.price), "currency": observation.currency}
    return {
        **common,
        "value": decimal_string(observation.rate),
        "currency": observation.quote_currency,
        "base_currency": observation.base_currency,
        "quote_currency": observation.quote_currency,
    }


@app.get("/api/v1/analytics/returns/example", tags=["analytics"])
def get_synthetic_return_attribution_example(
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    # This fixture is intentionally isolated from portfolio settlement and is
    # not presented as a valuation of the authenticated user's portfolio.
    start_at = datetime(2026, 11, 30, 21, tzinfo=timezone.utc)
    end_at = datetime(2026, 12, 1, 21, tzinfo=timezone.utc)
    start_price = db.scalar(select(PriceObservation).where(
        PriceObservation.instrument == "SYNRET",
        PriceObservation.reference_date == start_at,
        PriceObservation.version == 1,
    ))
    end_price = db.scalar(select(PriceObservation).where(
        PriceObservation.instrument == "SYNRET",
        PriceObservation.reference_date == end_at,
        PriceObservation.version == 1,
    ))
    start_fx = db.scalar(select(FxObservation).where(
        FxObservation.base_currency == "USD",
        FxObservation.quote_currency == "BRL",
        FxObservation.reference_date == start_at,
        FxObservation.version == 1,
    ))
    end_fx = db.scalar(select(FxObservation).where(
        FxObservation.base_currency == "USD",
        FxObservation.quote_currency == "BRL",
        FxObservation.reference_date == end_at,
        FxObservation.version == 1,
    ))
    if any(value is None for value in (start_price, end_price, start_fx, end_fx)):
        raise HTTPException(status_code=503, detail="Synthetic return example data is unavailable")
    assert start_price is not None and end_price is not None
    assert start_fx is not None and end_fx is not None

    fee = Decimal("2.00")
    deposit = Decimal("100.00")
    quantity = Decimal("4")
    result = calculate_attribution(
        quantity=quantity,
        start_price=start_price.price,
        end_price=end_price.price,
        start_fx_rate=start_fx.rate,
        end_fx_rate=end_fx.rate,
        fees=fee,
        base_currency="BRL",
        external_flows=(deposit,),
        income=Decimal("0"),
        sources={
            "price": (start_price.id, end_price.id),
            "fx": (start_fx.id, end_fx.id),
            "fees": ("synthetic-fee-v1",),
            "income": ("synthetic-no-income-v1",),
        },
    )
    missing_fx_result = calculate_attribution(
        quantity=quantity,
        start_price=start_price.price,
        end_price=end_price.price,
        start_fx_rate=None,
        end_fx_rate=end_fx.rate,
        fees=fee,
        base_currency="BRL",
        external_flows=(deposit,),
        income=Decimal("0"),
        sources={
            "price": (start_price.id, end_price.id),
            "fx": (end_fx.id,),
        },
    )
    data = result.to_jsonable()
    opening_portfolio_value = result.opening_position_value
    closing_portfolio_value = None
    if result.closing_position_value is not None and result.income_effect is not None:
        closing_portfolio_value = money(
            result.closing_position_value
            + result.external_flow_total
            + result.fee_effect
            + result.income_effect
        )
    return {
        "scenario_id": "synthetic-us-stock-return-v1",
        "label": "Fictional USD stock return example",
        **data,
        "quantity": decimal_string(quantity),
        "start_price": synthetic_observation_json(start_price),
        "end_price": synthetic_observation_json(end_price),
        "start_fx": synthetic_observation_json(start_fx),
        "end_fx": synthetic_observation_json(end_fx),
        "fee_input": {
            "value": decimal_string(fee),
            "currency": "BRL",
            "source": "Explicit fictional fee input; no fee schedule is implied.",
        },
        "income_input": {
            "value": "0.00",
            "currency": "BRL",
            "source": "Explicit no-income assumption for this fictional example; distributions are not inferred from deposits.",
        },
        "flow_input": {
            "value": decimal_string(deposit),
            "currency": "BRL",
            "timing": "period_end",
            "source": "Synthetic external deposit, excluded from investment gain.",
        },
        "opening_portfolio_value": decimal_string(opening_portfolio_value),
        "closing_portfolio_value": decimal_string(closing_portfolio_value),
        "missing_fx_example": {
            **missing_fx_result.to_jsonable(),
            "missing_observation": "start_fx",
        },
    }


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
            "can_confirm": batch.actor_id == actor.user_id and batch.status == "preview",
            "can_resume": batch.actor_id == actor.user_id and batch.status in {"queued", "processing"},
            "headers": headers,
            "rows": [{"source_line": row["source_line"], "external_id": row["external_id"], "payload": row["payload"], "errors": row["errors"], "status": "rejected" if row["errors"] else "pending"} for row in rows],
        }
    return response


def utc_isoformat(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


def import_batch_summary(batch: ImportBatch, actor_user_id: str, outcomes: dict[str, int]) -> dict:
    return {
        "id": batch.id,
        "portfolio_id": batch.portfolio_id,
        "status": batch.status,
        "row_count": batch.row_count,
        "base_version": batch.base_version,
        "accepted_count": outcomes.get("accepted", 0),
        "rejected_count": outcomes.get("rejected", 0),
        "pending_count": outcomes.get("pending", 0),
        "created_at": utc_isoformat(batch.created_at),
        "updated_at": utc_isoformat(batch.updated_at),
        "can_confirm": batch.actor_id == actor_user_id and batch.status == "preview",
        "can_resume": batch.actor_id == actor_user_id and batch.status in {"queued", "processing"},
    }


@app.get("/api/v1/portfolios/{portfolio_id}/imports", tags=["imports"])
def list_imports(
    portfolio_id: str,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    require_portfolio(db, portfolio_id, actor)
    filters = (
        ImportBatch.portfolio_id == portfolio_id,
        ImportBatch.organization_id == actor.organization_id,
    )
    total = db.scalar(select(func.count(ImportBatch.id)).where(*filters)) or 0
    batches = list(db.scalars(
        select(ImportBatch)
        .where(*filters)
        .order_by(ImportBatch.created_at.desc(), ImportBatch.id.desc())
        .offset(offset)
        .limit(limit)
    ))
    outcomes_by_batch: dict[str, dict[str, int]] = {}
    if batches:
        outcome_rows = db.execute(
            select(ImportRow.batch_id, ImportRow.status, func.count())
            .where(ImportRow.batch_id.in_([batch.id for batch in batches]))
            .group_by(ImportRow.batch_id, ImportRow.status)
        )
        for batch_id, row_status, count in outcome_rows:
            outcomes_by_batch.setdefault(batch_id, {})[row_status] = count
    return {
        "items": [import_batch_summary(batch, actor.user_id, outcomes_by_batch.get(batch.id, {})) for batch in batches],
        "limit": limit,
        "offset": offset,
        "total": total,
        "retention_policy": "until_portfolio_deletion",
    }


def import_json(db: Session, batch: ImportBatch, actor_user_id: str) -> dict:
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
        "can_confirm": batch.actor_id == actor_user_id and batch.status == "preview",
        "can_resume": batch.actor_id == actor_user_id and batch.status in {"queued", "processing"},
        "rows": [{"id": row.id, "source_line": row.source_line, "external_id": row.external_id, "payload": row.payload, "errors": row.errors, "status": row.status, "ledger_entry_id": row.ledger_entry_id} for row in rows],
    }


@app.get("/api/v1/portfolios/{portfolio_id}/imports/{batch_id}", tags=["imports"])
def get_import(portfolio_id: str, batch_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    require_portfolio(db, portfolio_id, actor)
    batch = db.scalar(select(ImportBatch).where(ImportBatch.id == batch_id, ImportBatch.portfolio_id == portfolio_id, ImportBatch.organization_id == actor.organization_id))
    if batch is None:
        raise HTTPException(status_code=404, detail="Import batch not found")
    return import_json(db, batch, actor.user_id)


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
            response = {"id": entry.id, "cash_delta": decimal_string(entry.cash_delta), "reconciliation_id": reconciliation.id, "replayed": True}
        else:
            if portfolio.version != reconciliation.portfolio_version:
                raise HTTPException(status_code=409, detail="Portfolio changed after this reconciliation; compare balances again")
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

