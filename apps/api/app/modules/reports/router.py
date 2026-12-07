import hashlib

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Depends, Header, HTTPException, Response
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.http.dependencies import db_session, get_current_context, require_csrf
from app.models import AnalyticsJob, AuditEvent
from app.modules.identity import ActorContext
from app.modules.portfolios.lifecycle import require_portfolio
from app.modules.reports.service import ReportIdempotencyConflict, create_report_job, report_job_json
from app.modules.analytics.jobs import retry_analytics_job
from app.schemas import CreateReportRequest
from app.storage import get_object_bytes

router = APIRouter()

@router.post(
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

@router.get("/api/v1/portfolios/{portfolio_id}/reports/{report_id}", tags=["reports"])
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

@router.get("/api/v1/portfolios/{portfolio_id}/reports/{report_id}/download", tags=["reports"])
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

@router.post(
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
