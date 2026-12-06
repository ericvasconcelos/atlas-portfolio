from sqlalchemy import delete

from app.database import SessionLocal
from app.models import PriceObservation
from conftest import create_portfolio


def test_missing_price_marks_valuation_incomplete(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers)
    client.post(f"/api/v1/portfolios/{portfolio_id}/entries", headers={**auth_headers, "Idempotency-Key": "deposit"}, json={"kind": "deposit", "currency": "BRL", "amount": "100"})
    client.post(f"/api/v1/portfolios/{portfolio_id}/entries", headers={**auth_headers, "Idempotency-Key": "buy"}, json={"kind": "purchase", "currency": "BRL", "instrument": "ATLS", "quantity": "2", "unit_price": "10", "fees": "0"})
    with SessionLocal.begin() as db:
        db.execute(delete(PriceObservation).where(PriceObservation.instrument == "ATLS"))

    result = client.get(f"/api/v1/portfolios/{portfolio_id}/positions").json()
    assert result["completeness"] == "incomplete"
    assert result["portfolio_value"] is None
    assert result["positions"][0]["market_value"] is None


def test_dashboard_and_positions_share_same_values(identity, auth_headers):
    portfolio_id = create_portfolio(identity["client"], auth_headers)
    client = identity["client"]
    client.post(f"/api/v1/portfolios/{portfolio_id}/entries", headers={**auth_headers, "Idempotency-Key": "cash"}, json={"kind": "deposit", "currency": "BRL", "amount": "200"})
    client.post(f"/api/v1/portfolios/{portfolio_id}/entries", headers={**auth_headers, "Idempotency-Key": "buy"}, json={"kind": "purchase", "currency": "BRL", "instrument": "ATLS", "quantity": "10", "unit_price": "10", "fees": "2"})
    positions = client.get(f"/api/v1/portfolios/{portfolio_id}/positions").json()
    dashboard = client.get(f"/api/v1/portfolios/{portfolio_id}/dashboard").json()
    assert positions["cash"] == dashboard["cash"] == "98.00"
    assert positions["portfolio_value"] == dashboard["portfolio_value"] == "218.00"
