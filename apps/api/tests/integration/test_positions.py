from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.database import SessionLocal
from app.models import DbSession, Membership, Organization, PortfolioGrant, PriceObservation, User
from app.modules.identity.session import SESSION_COOKIE, token_hash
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


def test_stale_price_keeps_cash_and_known_quote_but_withholds_portfolio_total(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Stale quote")
    client.post(
        f"/api/v1/portfolios/{portfolio_id}/entries",
        headers={**auth_headers, "Idempotency-Key": "stale-cash"},
        json={"kind": "deposit", "currency": "BRL", "amount": "100"},
    )
    client.post(
        f"/api/v1/portfolios/{portfolio_id}/entries",
        headers={**auth_headers, "Idempotency-Key": "stale-buy"},
        json={"kind": "purchase", "currency": "BRL", "instrument": "ATLS", "quantity": "2", "unit_price": "10", "fees": "0"},
    )
    with SessionLocal.begin() as db:
        db.execute(delete(PriceObservation).where(PriceObservation.instrument == "ATLS"))
        db.add(PriceObservation(
            instrument="ATLS",
            price=12,
            currency="BRL",
            source="Stale test fixture",
            reference_date=datetime(2000, 1, 3, 21, tzinfo=timezone.utc),
            version=1,
            quality="fictional",
        ))

    result = client.get(f"/api/v1/portfolios/{portfolio_id}/dashboard").json()

    assert result["cash"] == "80.00"
    assert result["completeness"] == "incomplete"
    assert result["position_value"] is None
    assert result["portfolio_value"] is None
    assert result["positions"][0]["market_value"] == "24.00"
    assert result["positions"][0]["price"]["freshness"] == "stale"


def test_dashboard_and_positions_share_same_values(identity, auth_headers):
    portfolio_id = create_portfolio(identity["client"], auth_headers)
    client = identity["client"]
    client.post(f"/api/v1/portfolios/{portfolio_id}/entries", headers={**auth_headers, "Idempotency-Key": "cash"}, json={"kind": "deposit", "currency": "BRL", "amount": "200"})
    client.post(f"/api/v1/portfolios/{portfolio_id}/entries", headers={**auth_headers, "Idempotency-Key": "buy"}, json={"kind": "purchase", "currency": "BRL", "instrument": "ATLS", "quantity": "10", "unit_price": "10", "fees": "2"})
    positions_response = client.get(f"/api/v1/portfolios/{portfolio_id}/positions")
    dashboard_response = client.get(f"/api/v1/portfolios/{portfolio_id}/dashboard")
    assert positions_response.status_code == dashboard_response.status_code == 200
    positions = positions_response.json()
    dashboard = dashboard_response.json()
    assert dashboard.pop("portfolio") == client.get(f"/api/v1/portfolios/{portfolio_id}").json()
    assert positions == dashboard
    assert positions["cash"] == "98.00"
    assert positions["portfolio_value"] == "218.00"
    assert positions["positions"][0]["price"] == {
        "value": "12.0000000000",
        "currency": "BRL",
        "source": "Test fixture v9999",
        "reference_date": "2026-12-05T21:00:00+00:00",
        "version": 9999,
        "quality": "fictional",
        "freshness": "fresh",
    }


def test_dashboard_and_positions_require_session_organization_and_grant(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers)
    paths = [f"/api/v1/portfolios/{portfolio_id}/{view}" for view in ("positions", "dashboard")]
    with TestClient(client.app) as other:
        for path in paths:
            response = other.get(path)
            assert (response.status_code, response.json()) == (401, {"detail": "Authentication required"})

        suffix = uuid4().hex
        session_token = f"reader-{suffix}"
        with SessionLocal.begin() as db:
            outside = Organization(slug=f"positions-{suffix}", name="Other organization")
            reader = User(oidc_subject=f"positions-{suffix}", email=f"{suffix}@example.test", display_name="Reader")
            db.add_all([outside, reader])
            db.flush()
            membership = Membership(organization_id=outside.id, user_id=reader.id, active=True)
            db.add(membership)
            db.add(DbSession(
                token_hash=token_hash(session_token),
                user_id=reader.id,
                expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
            ))
            db.flush()
            membership_id, reader_id = membership.id, reader.id

        other.cookies.set(SESSION_COOKIE, session_token)
        for path in paths:
            response = other.get(path)
            assert (response.status_code, response.json()) == (404, {"detail": "Portfolio not found"})

        with SessionLocal.begin() as db:
            db.get(Membership, membership_id).organization_id = identity["organization_id"]
        for path in paths:
            response = other.get(path)
            assert (response.status_code, response.json()) == (404, {"detail": "Portfolio not found"})

        with SessionLocal.begin() as db:
            db.add(PortfolioGrant(portfolio_id=portfolio_id, user_id=reader_id, permission="viewer"))
        for path in paths:
            response = other.get(path)
            assert response.status_code == 200
            assert response.json()["portfolio_id"] == portfolio_id
