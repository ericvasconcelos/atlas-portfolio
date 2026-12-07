from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.database import SessionLocal
from app.main import app
from app.models import DbSession, Instrument, Membership, Organization, PriceObservation, User
from app.modules.identity.session import token_hash


@pytest.fixture
def identity(monkeypatch):
    monkeypatch.setenv("ATLAS_DASHBOARD_AS_OF", "2026-12-07T21:00:00Z")
    suffix = uuid4().hex
    csrf = f"csrf-{suffix}"
    session_token = f"session-{suffix}"
    with SessionLocal.begin() as db:
        organization = Organization(slug=f"test-{suffix}", name="Test Organization")
        user = User(oidc_subject=f"test-subject-{suffix}", email=f"{suffix}@example.test", display_name="Test Investor")
        db.add_all([organization, user])
        db.flush()
        membership = Membership(organization_id=organization.id, user_id=user.id, role="investor", active=True)
        db.add(membership)
        db.add(DbSession(token_hash=token_hash(session_token), user_id=user.id, expires_at=datetime.now(timezone.utc) + timedelta(hours=1)))
        for symbol, name in (("ATLS", "Atlas Demo Fund"), ("RIVR", "River Systems")):
            if db.get(Instrument, symbol) is None:
                db.add(Instrument(symbol=symbol, name=name, currency="BRL", quantity_precision=8, active=True))
                db.flush()
            existing_price = db.scalar(select(PriceObservation).where(PriceObservation.instrument == symbol, PriceObservation.version == 9999))
            if existing_price is None:
                db.add(PriceObservation(
                    instrument=symbol,
                    price=Decimal("12.00"),
                    currency="BRL",
                    source="Test fixture v9999",
                    reference_date=datetime(2026, 12, 5, 21, tzinfo=timezone.utc),
                    version=9999,
                    quality="fictional",
                ))
    with TestClient(app) as client:
        client.cookies.set("atlas_session", session_token)
        client.cookies.set("atlas_csrf", csrf)
        yield {"client": client, "csrf": csrf, "organization_id": organization.id, "user_id": user.id}


@pytest.fixture
def auth_headers(identity):
    return {"X-CSRF-Token": identity["csrf"]}


def create_portfolio(client: TestClient, headers: dict[str, str], name: str = "Test Portfolio") -> str:
    response = client.post("/api/v1/portfolios", headers=headers, json={"name": name, "base_currency": "BRL"})
    assert response.status_code == 201, response.text
    return response.json()["id"]
