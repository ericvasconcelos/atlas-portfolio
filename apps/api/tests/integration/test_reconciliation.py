from conftest import create_portfolio
from sqlalchemy import select

from app.database import SessionLocal
from app.models import LedgerEntry


def post_entry(client, portfolio_id, headers, key, payload):
    return client.post(f"/api/v1/portfolios/{portfolio_id}/entries", headers={**headers, "Idempotency-Key": key}, json=payload)


def test_missing_fee_adjustment_preserves_both_reconciliations(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Reconciliation oracle")
    assert post_entry(client, portfolio_id, auth_headers, "deposit", {"kind": "deposit", "currency": "BRL", "amount": "200"}).status_code == 201
    assert post_entry(client, portfolio_id, auth_headers, "buy", {"kind": "purchase", "currency": "BRL", "instrument": "ATLS", "quantity": "10", "unit_price": "10", "fees": "2"}).status_code == 201
    assert post_entry(client, portfolio_id, auth_headers, "sale-without-fee", {"kind": "sale", "currency": "BRL", "instrument": "ATLS", "quantity": "4", "unit_price": "12", "fees": "0"}).status_code == 201

    first = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reconciliations",
        headers=auth_headers,
        json={"statement_balance": "145", "currency": "BRL", "tolerance": "0.01"},
    )
    assert first.status_code == 201, first.text
    assert first.json()["ledger_balance"] == "146.00"
    assert first.json()["difference"] == "1.00"
    adjustment = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reconciliations/{first.json()['id']}/adjustments",
        headers={**auth_headers, "Idempotency-Key": "missing-sale-fee"},
        json={"amount": "1.00"},
    )
    assert adjustment.status_code == 201, adjustment.text
    second = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reconciliations",
        headers=auth_headers,
        json={"statement_balance": "145", "currency": "BRL", "tolerance": "0.01"},
    )
    assert second.status_code == 201
    assert second.json()["difference"] == "0.00"
    history = client.get(f"/api/v1/portfolios/{portfolio_id}/reconciliations").json()["items"]
    assert len(history) == 2
    assert history[0]["difference"] == "1.00"
    assert history[1]["difference"] == "0.00"
    assert history[0]["adjustment_entry_id"] == adjustment.json()["id"]
    assert history[1]["adjustment_entry_id"] is None
    assert client.get(f"/api/v1/portfolios/{portfolio_id}/positions").json()["portfolio_value"] == "217.00"


def test_adjustment_requires_current_comparison_and_replay_does_not_duplicate(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Revision checked adjustment")
    assert post_entry(client, portfolio_id, auth_headers, "deposit", {"kind": "deposit", "currency": "BRL", "amount": "146"}).status_code == 201
    first = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reconciliations",
        headers=auth_headers,
        json={"statement_balance": "145", "currency": "BRL", "tolerance": "0.01"},
    )
    assert first.status_code == 201, first.text

    assert post_entry(client, portfolio_id, auth_headers, "unrelated-entry", {"kind": "deposit", "currency": "BRL", "amount": "1"}).status_code == 201
    stale_adjustment = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reconciliations/{first.json()['id']}/adjustments",
        headers={**auth_headers, "Idempotency-Key": "stale-adjustment"},
        json={"amount": "1.00"},
    )
    assert stale_adjustment.status_code == 409
    assert "compare balances again" in stale_adjustment.json()["detail"]
    assert client.get(f"/api/v1/portfolios/{portfolio_id}/positions").json()["cash"] == "147.00"

    refreshed = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reconciliations",
        headers=auth_headers,
        json={"statement_balance": "146", "currency": "BRL", "tolerance": "0.01"},
    )
    assert refreshed.status_code == 201
    endpoint = f"/api/v1/portfolios/{portfolio_id}/reconciliations/{refreshed.json()['id']}/adjustments"
    adjustment_headers = {**auth_headers, "Idempotency-Key": "current-adjustment"}
    adjustment = client.post(endpoint, headers=adjustment_headers, json={"amount": "1.00"})
    replay = client.post(endpoint, headers=adjustment_headers, json={"amount": "1.00"})
    assert adjustment.status_code == 201
    assert replay.status_code == 201
    assert replay.json()["id"] == adjustment.json()["id"]
    assert replay.json()["replayed"] is True
    assert client.get(f"/api/v1/portfolios/{portfolio_id}/positions").json()["cash"] == "146.00"
    with SessionLocal() as db:
        adjustments = list(db.scalars(select(LedgerEntry).where(
            LedgerEntry.portfolio_id == portfolio_id,
            LedgerEntry.source == "reconciliation",
        )))
    assert len(adjustments) == 1
