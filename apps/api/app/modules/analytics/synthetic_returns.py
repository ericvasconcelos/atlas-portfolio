from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.formatting import decimal_string, utc_isoformat
from app.models import FxObservation, PriceObservation
from app.modules.analytics.attribution import calculate_attribution
from app.modules.portfolios.domain import money


class SyntheticExampleUnavailable(Exception):
    pass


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


def read_synthetic_returns(db: Session) -> dict:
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
        raise SyntheticExampleUnavailable("Synthetic return example data is unavailable")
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
