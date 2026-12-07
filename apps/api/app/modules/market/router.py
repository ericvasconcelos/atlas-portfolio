from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.http.dependencies import db_session, get_current_context
from app.models import Instrument
from app.modules.identity import ActorContext


router = APIRouter()


@router.get("/api/v1/assets", tags=["market"])
def list_assets(db: Session = Depends(db_session), actor: ActorContext = Depends(get_current_context)):
    assets = db.scalars(select(Instrument).where(Instrument.active.is_(True)).order_by(Instrument.symbol))
    return {"items": [{"symbol": row.symbol, "name": row.name, "currency": row.currency, "quantity_precision": row.quantity_precision} for row in assets]}
