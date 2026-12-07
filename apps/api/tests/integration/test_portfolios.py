from uuid import uuid4

from fastapi.testclient import TestClient

from app.database import SessionLocal
from app.models import DbSession, Membership, Organization, User
from app.modules.identity.session import token_hash
from conftest import create_portfolio


def test_portfolio_is_hidden_from_other_organizations(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers)
    assert client.get(f"/api/v1/portfolios/{portfolio_id}").status_code == 200

    suffix = uuid4().hex
    raw_token = f"other-{suffix}"
    with SessionLocal.begin() as db:
        organization = Organization(slug=f"other-{suffix}", name="Other Organization")
        user = User(oidc_subject=f"other-subject-{suffix}", email=f"other-{suffix}@example.test", display_name="Other User")
        db.add_all([organization, user])
        db.flush()
        db.add(Membership(organization_id=organization.id, user_id=user.id, role="investor", active=True))
        from datetime import datetime, timedelta, timezone
        db.add(DbSession(token_hash=token_hash(raw_token), user_id=user.id, expires_at=datetime.now(timezone.utc) + timedelta(hours=1)))
    with TestClient(client.app) as other:
        other.cookies.set("atlas_session", raw_token)
        response = other.get(f"/api/v1/portfolios/{portfolio_id}")
    assert response.status_code == 404


def test_portfolio_routes_require_a_session():
    with TestClient(__import__("app.main", fromlist=["app"]).app) as client:
        assert client.get("/api/v1/portfolios").status_code == 401
