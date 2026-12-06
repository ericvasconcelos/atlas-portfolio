import csv
import hashlib
import io
import json
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import select

from app.database import SessionLocal
from app.ledger import DomainConflict, apply_entry, require_portfolio
from app.models import ImportBatch, ImportRow, Membership, Portfolio, User
from app.security import ActorContext


REQUIRED_COLUMNS = {"external_id", "kind", "currency", "effective_at"}
SUPPORTED_KINDS = {"deposit", "purchase", "sale", "fee"}


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def mapping_digest(version: str, headers: list[str]) -> str:
    value = json.dumps({"version": version, "headers": headers}, sort_keys=True, separators=(",", ":"))
    return sha256(value.encode("utf-8"))


def parse_csv(data: bytes, mapping_version: str) -> tuple[str, list[str], list[dict]]:
    try:
        source = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(status_code=422, detail="CSV file must use UTF-8 encoding")
    reader = csv.DictReader(io.StringIO(source))
    headers = [str(column or "").strip() for column in (reader.fieldnames or [])]
    if not headers or not REQUIRED_COLUMNS.issubset(set(headers)):
        missing = sorted(REQUIRED_COLUMNS - set(headers))
        raise HTTPException(status_code=422, detail=f"CSV is missing required columns: {', '.join(missing)}")
    mapping_hash = mapping_digest(mapping_version, headers)
    seen_ids: set[str] = set()
    rows: list[dict] = []
    for line, raw in enumerate(reader, start=2):
        values = {str(key or "").strip(): str(value or "").strip() for key, value in raw.items()}
        external_id = values.get("external_id", "")
        kind = values.get("kind", "").lower()
        errors: list[str] = []
        if not external_id:
            errors.append("External ID is required")
        elif external_id in seen_ids:
            errors.append("Duplicate external ID in this file")
        seen_ids.add(external_id)
        if kind not in SUPPORTED_KINDS:
            errors.append("Unsupported transaction type")
        currency = values.get("currency", "").upper()
        if len(currency) != 3 or not currency.isalpha():
            errors.append("Currency must be a three-letter code")
        effective_at = values.get("effective_at", "")
        try:
            parsed_date = datetime.fromisoformat(effective_at.replace("Z", "+00:00"))
            if parsed_date.tzinfo is None:
                errors.append("Effective date must include a timezone")
        except ValueError:
            errors.append("Effective date must be an ISO 8601 timestamp")
        if kind in {"deposit", "fee"} and not values.get("amount"):
            errors.append("Amount is required")
        if kind in {"purchase", "sale"}:
            for field in ("instrument", "quantity", "unit_price"):
                if not values.get(field):
                    errors.append(f"{field.replace('_', ' ').title()} is required")
        payload = {
            "kind": kind,
            "currency": currency,
            "amount": values.get("amount") or None,
            "instrument": values.get("instrument", "").upper() or None,
            "quantity": values.get("quantity") or None,
            "unit_price": values.get("unit_price") or None,
            "fees": values.get("fees") or "0",
            "effective_at": effective_at or None,
        }
        rows.append({"source_line": line, "external_id": external_id or None, "payload": payload, "errors": errors})
    if not rows:
        raise HTTPException(status_code=422, detail="CSV must contain at least one transaction")
    return mapping_hash, headers, rows


def process_import_batch(batch_id: str, *, stop_after: int | None = None) -> dict:
    with SessionLocal.begin() as db:
        batch = db.get(ImportBatch, batch_id)
        if batch is None:
            return {"status": "missing"}
        if batch.status == "completed" or batch.status == "partial":
            return {"status": batch.status, "processed": 0}
        batch.status = "processing"
        pending_rows = list(db.scalars(
            select(ImportRow)
            .where(ImportRow.batch_id == batch_id, ImportRow.status == "pending")
        ))
        def economic_order(row: ImportRow):
            value = row.payload.get("effective_at") or ""
            try:
                point = datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)
            except ValueError:
                point = datetime.max.replace(tzinfo=timezone.utc)
            return point, row.source_line
        pending_rows.sort(key=economic_order)
        pending_ids = [row.id for row in pending_rows]

    processed = 0
    for row_id in pending_ids:
        if stop_after is not None and processed >= stop_after:
            break
        try:
            with SessionLocal.begin() as db:
                row = db.get(ImportRow, row_id)
                batch = db.get(ImportBatch, batch_id)
                if row is None or batch is None or row.status != "pending":
                    continue
                if row.errors:
                    row.status = "rejected"
                    row.processed_at = datetime.now(timezone.utc)
                    processed += 1
                    continue
                portfolio = db.scalar(select(Portfolio).where(Portfolio.id == batch.portfolio_id).with_for_update())
                if portfolio is None:
                    raise DomainConflict("Portfolio no longer exists")
                user = db.get(User, batch.actor_id)
                membership = db.scalar(select(Membership).where(
                    Membership.user_id == batch.actor_id,
                    Membership.organization_id == batch.organization_id,
                    Membership.active.is_(True),
                ))
                if user is None or membership is None:
                    raise DomainConflict("Import owner no longer has portfolio access")
                actor = ActorContext(user.id, membership.organization_id, user.email, user.display_name, membership.role)
                key_suffix = row.external_id or row.id
                response, _ = apply_entry(
                    db,
                    portfolio=portfolio,
                    actor=actor,
                    payload=row.payload,
                    idempotency_key=f"import:{batch.id}:{key_suffix}",
                    source="import",
                    external_key=row.id,
                )
                row.status = "accepted"
                row.ledger_entry_id = response["id"]
                row.processed_at = datetime.now(timezone.utc)
                processed += 1
        except (DomainConflict, HTTPException, ValueError) as error:
            detail = error.detail if isinstance(error, HTTPException) else str(error)
            with SessionLocal.begin() as db:
                row = db.get(ImportRow, row_id)
                if row is not None and row.status == "pending":
                    row.status = "rejected"
                    row.errors = [detail]
                    row.processed_at = datetime.now(timezone.utc)
            processed += 1

    with SessionLocal.begin() as db:
        batch = db.get(ImportBatch, batch_id)
        rows = list(db.scalars(select(ImportRow).where(ImportRow.batch_id == batch_id)))
        pending = any(row.status == "pending" for row in rows)
        if pending:
            batch.status = "queued"
        elif any(row.status == "rejected" for row in rows):
            batch.status = "partial"
        else:
            batch.status = "completed"
        return {
            "status": batch.status,
            "processed": processed,
            "accepted": sum(row.status == "accepted" for row in rows),
            "rejected": sum(row.status == "rejected" for row in rows),
            "pending": sum(row.status == "pending" for row in rows),
        }
