from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.http.dependencies import db_session, get_current_context, require_csrf
from app.modules.analytics.synthetic_returns import SyntheticExampleUnavailable, read_synthetic_returns
from app.modules.analytics.valuation import create_snapshot_for_portfolio, read_snapshot
from app.modules.identity import ActorContext
from app.schemas import CreateValuationRequest


router = APIRouter()


@router.post(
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
        response, replayed = create_snapshot_for_portfolio(
            db, portfolio_id, actor, valuation_at=body.valuation_at, knowledge_cutoff=body.knowledge_cutoff
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error))
    return JSONResponse(status_code=200 if replayed else 201, content=response)


@router.get("/api/v1/portfolios/{portfolio_id}/valuations/{valuation_id}", tags=["valuations"])
def get_portfolio_valuation(
    portfolio_id: str,
    valuation_id: str,
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    return read_snapshot(db, portfolio_id, valuation_id, actor)


@router.get("/api/v1/analytics/returns/example", tags=["analytics"])
def get_synthetic_return_attribution_example(
    db: Session = Depends(db_session),
    actor: ActorContext = Depends(get_current_context),
):
    try:
        return read_synthetic_returns(db)
    except SyntheticExampleUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error))
