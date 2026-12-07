from datetime import datetime, timezone
import os

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.http.dependencies import db_session, get_current_context, require_csrf
from app.models import AuditEvent, ImportBatch, ImportRow, OutboxEvent
from app.modules.identity import ActorContext
from app.modules.imports.service import mapping_digest, parse_csv, sha256
from app.modules.portfolios.lifecycle import require_portfolio
from app.schemas import ConfirmImportRequest
from app.storage import put_upload

router = APIRouter()

@router.post("/api/v1/portfolios/{portfolio_id}/imports", status_code=201, tags=["imports"], dependencies=[Depends(require_csrf)])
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

@router.get("/api/v1/portfolios/{portfolio_id}/imports", tags=["imports"])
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

@router.get("/api/v1/portfolios/{portfolio_id}/imports/{batch_id}", tags=["imports"])
def get_import(portfolio_id: str, batch_id: str, db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    require_portfolio(db, portfolio_id, actor)
    batch = db.scalar(select(ImportBatch).where(ImportBatch.id == batch_id, ImportBatch.portfolio_id == portfolio_id, ImportBatch.organization_id == actor.organization_id))
    if batch is None:
        raise HTTPException(status_code=404, detail="Import batch not found")
    return import_json(db, batch, actor.user_id)

@router.post("/api/v1/portfolios/{portfolio_id}/imports/{batch_id}/confirm", status_code=202, tags=["imports"], dependencies=[Depends(require_csrf)])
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

@router.post("/api/v1/portfolios/{portfolio_id}/imports/{batch_id}/resume", status_code=202, tags=["imports"], dependencies=[Depends(require_csrf)])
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
