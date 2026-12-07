from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import FxObservation, PriceObservation


def price_at(
    db: Session,
    *,
    instrument: str,
    valuation_at: datetime,
    knowledge_cutoff: datetime,
) -> PriceObservation | None:
    return db.scalar(
        select(PriceObservation)
        .where(
            PriceObservation.instrument == instrument,
            PriceObservation.reference_date <= valuation_at,
            PriceObservation.created_at <= knowledge_cutoff,
        )
        .order_by(PriceObservation.reference_date.desc(), PriceObservation.version.desc())
        .limit(1)
    )


def fx_at(
    db: Session,
    *,
    base_currency: str,
    quote_currency: str,
    valuation_at: datetime,
    knowledge_cutoff: datetime,
) -> FxObservation | None:
    return db.scalar(
        select(FxObservation)
        .where(
            FxObservation.base_currency == base_currency,
            FxObservation.quote_currency == quote_currency,
            FxObservation.reference_date <= valuation_at,
            FxObservation.created_at <= knowledge_cutoff,
        )
        .order_by(FxObservation.reference_date.desc(), FxObservation.version.desc())
        .limit(1)
    )


def latest_prices(db: Session, symbols: list[str]) -> dict[str, PriceObservation]:
    if not symbols:
        return {}
    observations = db.scalars(
        select(PriceObservation)
        .where(PriceObservation.instrument.in_(symbols))
        .order_by(PriceObservation.reference_date.desc(), PriceObservation.version.desc())
    )
    result = {}
    for observation in observations:
        result.setdefault(observation.instrument, observation)
    return result
