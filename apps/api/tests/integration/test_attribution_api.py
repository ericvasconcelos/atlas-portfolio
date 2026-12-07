from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import select

from app.database import SessionLocal
from app.models import FxObservation, Instrument, PriceObservation


START_AT = datetime(2026, 11, 30, 21, tzinfo=timezone.utc)
END_AT = datetime(2026, 12, 1, 21, tzinfo=timezone.utc)


def ensure_synthetic_return_fixture():
    with SessionLocal.begin() as db:
        instrument = db.get(Instrument, "SYNRET")
        if instrument is None:
            db.add(Instrument(
                symbol="SYNRET",
                name="Synthetic Attribution Fixture",
                currency="USD",
                quantity_precision=8,
                active=False,
            ))
        for timestamp, value in ((START_AT, "10.00"), (END_AT, "12.50")):
            price = db.scalar(select(PriceObservation).where(
                PriceObservation.instrument == "SYNRET",
                PriceObservation.reference_date == timestamp,
                PriceObservation.version == 1,
            ))
            if price is None:
                db.add(PriceObservation(
                    instrument="SYNRET",
                    price=Decimal(value),
                    currency="USD",
                    source="Atlas synthetic return attribution fixture v1",
                    reference_date=timestamp,
                    version=1,
                    quality="fictional",
                    created_at=timestamp.replace(hour=22),
                ))
            fx = db.scalar(select(FxObservation).where(
                FxObservation.base_currency == "USD",
                FxObservation.quote_currency == "BRL",
                FxObservation.reference_date == timestamp,
                FxObservation.version == 1,
            ))
            if fx is None:
                db.add(FxObservation(
                    base_currency="USD",
                    quote_currency="BRL",
                    rate=Decimal("5.00") if timestamp == START_AT else Decimal("5.44"),
                    source="Atlas synthetic return attribution fixture v1",
                    reference_date=timestamp,
                    version=1,
                    quality="fictional",
                    created_at=timestamp.replace(hour=22),
                ))


def test_attribution_endpoint_matches_the_reproducible_decimal_bridge(identity):
    ensure_synthetic_return_fixture()
    response = identity["client"].get("/api/v1/analytics/returns/example")
    assert response.status_code == 200, response.text
    result = response.json()

    assert result["scenario_id"] == "synthetic-us-stock-return-v1"
    assert result["label"] == "Fictional USD stock return example"
    assert result["completeness"] == "complete"
    assert result["base_currency"] == "BRL"
    assert result["price_effect"] == "50.00"
    assert result["fx_effect"] == "22.00"
    assert result["fee_effect"] == "-2.00"
    assert result["income_effect"] == "0.00"
    assert result["investment_gain"] == "70.00"
    assert result["external_flow_total"] == "100.00"
    assert result["portfolio_value_change"] == "170.00"
    assert result["opening_portfolio_value"] == "200.00"
    assert result["closing_portfolio_value"] == "370.00"
    assert (
        Decimal(result["price_effect"])
        + Decimal(result["fx_effect"])
        + Decimal(result["fee_effect"])
        + Decimal(result["income_effect"])
    ) == Decimal(result["investment_gain"])
    assert result["flow_input"]["timing"] == "period_end"
    assert Decimal(result["start_price"]["value"]) == Decimal("10.00")
    assert Decimal(result["end_price"]["value"]) == Decimal("12.50")
    assert Decimal(result["start_fx"]["value"]) == Decimal("5.00")
    assert Decimal(result["end_fx"]["value"]) == Decimal("5.44")
    assert result["start_price"]["id"] in result["sources"]["price"]
    assert result["start_fx"]["id"] in result["sources"]["fx"]
    assert result["gaps"] == []
    assert result["missing_fx_example"]["completeness"] == "incomplete"
    assert result["missing_fx_example"]["investment_gain"] is None
    assert result["missing_fx_example"]["portfolio_value_change"] is None
    assert result["missing_fx_example"]["missing_observation"] == "start_fx"
    assert "missing_start_fx" in result["missing_fx_example"]["gaps"]


def test_attribution_example_requires_an_authenticated_session(identity):
    response = identity["client"].get("/api/v1/analytics/returns/example")
    assert response.status_code == 200

    identity["client"].cookies.delete("atlas_session")
    anonymous = identity["client"].get("/api/v1/analytics/returns/example")
    assert anonymous.status_code == 401
