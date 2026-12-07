from datetime import datetime, timedelta, timezone
from uuid import uuid4

from conftest import create_portfolio

from app.database import SessionLocal
from app.models import AuditEvent, DbSession, Membership, Organization, User, ValuationRun
from app.modules.identity.session import token_hash
from sqlalchemy import select


def test_valuation_snapshot_is_immutable_and_replayable(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Snapshot portfolio")
    now = datetime.now(timezone.utc)
    effective_at = now - timedelta(minutes=5)
    deposit = client.post(
        f"/api/v1/portfolios/{portfolio_id}/entries",
        headers={**auth_headers, "Idempotency-Key": "snapshot-cash"},
        json={
            "kind": "deposit",
            "currency": "BRL",
            "amount": "145.00",
            "effective_at": effective_at.isoformat(),
        },
    )
    assert deposit.status_code == 201, deposit.text

    now = datetime.now(timezone.utc)
    request = {
        "valuation_at": (now - timedelta(minutes=1)).isoformat(),
        "knowledge_cutoff": now.isoformat(),
    }
    first = client.post(
        f"/api/v1/portfolios/{portfolio_id}/valuations",
        headers=auth_headers,
        json=request,
    )
    assert first.status_code == 201, first.text
    result = first.json()
    assert result["cash"] == "145.00"
    assert result["position_value"] == "0.00"
    assert result["portfolio_value"] == "145.00"
    assert result["completeness"] == "complete"
    assert result["replayed"] is False
    assert result["manifest"]["portfolio_version"] == result["portfolio_version"]
    assert result["manifest"]["ledger_entry_ids"]

    repeated = client.post(
        f"/api/v1/portfolios/{portfolio_id}/valuations",
        headers=auth_headers,
        json=request,
    )
    assert repeated.status_code == 200, repeated.text
    assert repeated.json()["id"] == result["id"]
    assert repeated.json()["manifest_hash"] == result["manifest_hash"]
    assert repeated.json()["replayed"] is True

    fetched = client.get(f"/api/v1/portfolios/{portfolio_id}/valuations/{result['id']}")
    assert fetched.status_code == 200, fetched.text
    assert fetched.json()["manifest"] == result["manifest"]
    assert fetched.json()["cash"] == "145.00"

    with SessionLocal() as db:
        assert db.scalar(select(ValuationRun.id).where(ValuationRun.portfolio_id == portfolio_id)) == result["id"]
        audit_actions = list(db.scalars(select(AuditEvent.action).where(AuditEvent.resource_id == result["id"])))
        assert audit_actions.count("valuation.snapshot_created") == 1
        assert audit_actions.count("valuation.snapshot_reopened") == 1


def test_valuation_requests_require_timezone_and_csrf(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers)
    no_csrf = client.post(
        f"/api/v1/portfolios/{portfolio_id}/valuations",
        json={"valuation_at": "2026-12-06T21:00:00", "knowledge_cutoff": "2026-12-06T21:00:00Z"},
    )
    assert no_csrf.status_code == 403

    invalid_time = client.post(
        f"/api/v1/portfolios/{portfolio_id}/valuations",
        headers=auth_headers,
        json={"valuation_at": "2026-12-06T21:00:00", "knowledge_cutoff": "2026-12-06T21:00:00Z"},
    )
    assert invalid_time.status_code == 422


def test_valuation_lookup_is_bound_to_the_requested_portfolio(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Snapshot owner")
    other_portfolio_id = create_portfolio(client, auth_headers, "Different portfolio")
    now = datetime.now(timezone.utc)
    result = client.post(
        f"/api/v1/portfolios/{portfolio_id}/valuations",
        headers=auth_headers,
        json={
            "valuation_at": (now - timedelta(minutes=5)).isoformat(),
            "knowledge_cutoff": now.isoformat(),
        },
    )
    assert result.status_code == 201, result.text

    hidden = client.get(f"/api/v1/portfolios/{other_portfolio_id}/valuations/{result.json()['id']}")
    assert hidden.status_code == 404
    assert hidden.json()["detail"] == "Valuation snapshot not found"


def test_valuation_lookup_is_hidden_from_another_organization(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Organization-scoped snapshot")
    now = datetime.now(timezone.utc)
    result = client.post(
        f"/api/v1/portfolios/{portfolio_id}/valuations",
        headers=auth_headers,
        json={
            "valuation_at": (now - timedelta(minutes=5)).isoformat(),
            "knowledge_cutoff": now.isoformat(),
        },
    )
    assert result.status_code == 201, result.text

    other_token = f"other-org-session-{uuid4().hex}"
    with SessionLocal.begin() as db:
        organization = Organization(slug=f"other-org-{uuid4().hex}", name="Other Organization")
        user = User(
            oidc_subject=f"other-org-subject-{uuid4().hex}",
            email=f"other-org-{uuid4().hex}@example.test",
            display_name="Other Organization User",
        )
        db.add_all([organization, user])
        db.flush()
        db.add_all([
            Membership(organization_id=organization.id, user_id=user.id, role="analyst", active=True),
            DbSession(
                token_hash=token_hash(other_token),
                user_id=user.id,
                expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
            ),
        ])

    client.cookies.set("atlas_session", other_token)
    hidden = client.get(f"/api/v1/portfolios/{portfolio_id}/valuations/{result.json()['id']}")
    assert hidden.status_code == 404
    assert hidden.json()["detail"] == "Portfolio not found"
