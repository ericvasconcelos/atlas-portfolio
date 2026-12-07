from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.http.dependencies import db_session, get_current_context, require_csrf
from app.models import AnalyticsJob, AuditEvent, ValuationRun
from app.modules.identity import ActorContext
from app.modules.portfolios.domain import decimal_value
from app.modules.portfolios.lifecycle import require_portfolio
from app.modules.simulations.service import (
    SimulationIdempotencyConflict, replay_simulation_job, simulation_job_json, submit_simulation,
)
from app.schemas import CreateSimulationRequest

router = APIRouter()

@router.post(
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

@router.get("/api/v1/portfolios/{portfolio_id}/simulations/{job_id}", tags=["analytics"])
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

@router.post(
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
