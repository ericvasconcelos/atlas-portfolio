from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.database import SessionLocal
from app.models import AuditEvent, IdempotencyRecord, LedgerEntry, OutboxEvent
from conftest import create_portfolio


def test_deposit_replay_and_conflict_are_atomic(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers)
    headers = {**auth_headers, "Idempotency-Key": "deposit-200"}
    payload = {"kind": "deposit", "currency": "BRL", "amount": "200.00"}

    first = client.post(f"/api/v1/portfolios/{portfolio_id}/entries", headers=headers, json=payload)
    replay = client.post(f"/api/v1/portfolios/{portfolio_id}/entries", headers=headers, json=payload)
    changed = client.post(f"/api/v1/portfolios/{portfolio_id}/entries", headers=headers, json={**payload, "amount": "201.00"})

    assert first.status_code == 201, first.text
    assert first.json()["cash_balance"] == "200.00"
    assert replay.status_code == 200 and replay.json()["replayed"] is True
    assert changed.status_code == 409
    with SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(LedgerEntry).where(LedgerEntry.portfolio_id == portfolio_id)) == 1
        assert db.scalar(select(func.count()).select_from(IdempotencyRecord).where(IdempotencyRecord.actor_id == identity["user_id"], IdempotencyRecord.key == "deposit-200")) == 1
        assert db.scalar(select(func.count()).select_from(AuditEvent).where(AuditEvent.portfolio_id == portfolio_id, AuditEvent.action == "ledger.deposit")) == 1
        assert db.scalar(select(func.count()).select_from(OutboxEvent).where(
            OutboxEvent.event_type == "ledger.entry.accepted", OutboxEvent.aggregate_id == portfolio_id
        )) == 1


def test_concurrent_identical_deposits_share_one_committed_entry(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers)
    path = f"/api/v1/portfolios/{portfolio_id}/entries"
    headers = {**auth_headers, "Idempotency-Key": "concurrent-deposit"}
    payload = {"kind": "deposit", "currency": "BRL", "amount": "200.00"}
    start = Barrier(2, timeout=5)

    def deposit():
        with TestClient(client.app) as concurrent_client:
            concurrent_client.cookies.update(client.cookies)
            start.wait()
            return concurrent_client.post(path, headers=headers, json=payload)

    with ThreadPoolExecutor(max_workers=2) as threads:
        requests = [threads.submit(deposit), threads.submit(deposit)]
        first, replay = sorted((request.result() for request in requests), key=lambda response: -response.status_code)
    assert (first.status_code, replay.status_code) == (201, 200)
    assert replay.json() == {**first.json(), "replayed": True}
    dashboard = client.get(f"/api/v1/portfolios/{portfolio_id}/dashboard").json()
    assert dashboard["cash"] == "200.00"
    assert dashboard["portfolio_version"] == 2
    assert [item["id"] for item in client.get(path).json()["items"]] == [first.json()["id"]]


def test_decimal_values_must_be_json_strings(identity, auth_headers):
    portfolio_id = create_portfolio(identity["client"], auth_headers)
    response = identity["client"].post(
        f"/api/v1/portfolios/{portfolio_id}/entries",
        headers={**auth_headers, "Idempotency-Key": "numeric-json"},
        json={"kind": "deposit", "currency": "BRL", "amount": 200},
    )
    assert response.status_code == 422
