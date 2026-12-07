from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import select

from conftest import create_portfolio

from app.database import SessionLocal
from app.models import AnalyticsJob, LedgerEntry, Portfolio
from app.modules.analytics.jobs import process_analytics_job


AS_OF = datetime(2026, 12, 5, 21, 5, tzinfo=timezone.utc)


def _create_funded_valuation(client, headers, portfolio_id: str) -> dict:
    deposit = client.post(
        f"/api/v1/portfolios/{portfolio_id}/entries",
        headers={**headers, "Idempotency-Key": "simulation-cash-deposit"},
        json={
            "kind": "deposit",
            "currency": "BRL",
            "amount": "1000.00",
            "effective_at": "2026-12-05T20:00:00Z",
        },
    )
    assert deposit.status_code == 201, deposit.text
    cutoff = datetime.now(timezone.utc)
    valuation = client.post(
        f"/api/v1/portfolios/{portfolio_id}/valuations",
        headers=headers,
        json={
            "valuation_at": AS_OF.isoformat(),
            "knowledge_cutoff": cutoff.isoformat(),
        },
    )
    assert valuation.status_code == 201, valuation.text
    return valuation.json()


def _process_job(job_id: str) -> None:
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, job_id)
        assert job is not None
        attempt_id = job.current_attempt_id
    result = process_analytics_job(job_id, attempt_id)
    assert result["status"] == "completed"


def test_simulation_is_async_authorized_and_replayable_without_ledger_mutation(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Simulation portfolio")
    valuation = _create_funded_valuation(client, auth_headers, portfolio_id)
    with SessionLocal() as db:
        starting_version = db.get(Portfolio, portfolio_id).version
        starting_entries = list(db.scalars(select(LedgerEntry).where(LedgerEntry.portfolio_id == portfolio_id)))
    request = {
        "valuation_id": valuation["id"],
        "kind": "purchase",
        "instrument": "ATLS",
        "quantity": "1",
        "fees": "2.00",
    }
    submit_headers = {**auth_headers, "Idempotency-Key": "simulation-purchase-1"}
    submitted = client.post(
        f"/api/v1/portfolios/{portfolio_id}/simulations",
        headers=submit_headers,
        json=request,
    )
    assert submitted.status_code == 202, submitted.text
    job = submitted.json()
    assert job["status"] == "queued"
    assert job["input_manifest"]["portfolio_version"] == starting_version
    assert Decimal(job["input_manifest"]["scenario"]["price_observation"]["value"]) == Decimal("12.00")

    repeated_submission = client.post(
        f"/api/v1/portfolios/{portfolio_id}/simulations",
        headers=submit_headers,
        json=request,
    )
    assert repeated_submission.status_code == 200, repeated_submission.text
    assert repeated_submission.json()["id"] == job["id"]
    assert repeated_submission.json()["replayed"] is True

    conflicting_submission = client.post(
        f"/api/v1/portfolios/{portfolio_id}/simulations",
        headers=submit_headers,
        json={**request, "quantity": "2"},
    )
    assert conflicting_submission.status_code == 409

    _process_job(job["id"])
    completed = client.get(f"/api/v1/portfolios/{portfolio_id}/simulations/{job['id']}")
    assert completed.status_code == 200, completed.text
    result = completed.json()["result"]
    assert result["outcome"] == "accepted"
    assert result["quantity_after"] == "1"
    assert result["fees"] == "2.00"
    assert result["cash_before"] == "1000.00"
    assert result["cash_after"] == "986.00"
    assert result["concentration_after"]["ATLS"] == "1.20240481"

    replay = client.post(
        f"/api/v1/portfolios/{portfolio_id}/simulations/{job['id']}",
        headers={**auth_headers, "Idempotency-Key": "simulation-repeat-1"},
    )
    assert replay.status_code == 202, replay.text
    replayed_job = replay.json()
    assert replayed_job["input_manifest"] == job["input_manifest"]
    assert replayed_job["replay_of"] == job["id"]
    _process_job(replayed_job["id"])
    replay_result = client.get(
        f"/api/v1/portfolios/{portfolio_id}/simulations/{replayed_job['id']}"
    ).json()
    assert replay_result["result"] == result
    assert replay_result["result_matches_replay"] is True

    dashboard = client.get(f"/api/v1/portfolios/{portfolio_id}/dashboard")
    assert dashboard.status_code == 200
    assert Decimal(dashboard.json()["cash"]) == Decimal("1000.00")
    with SessionLocal() as db:
        assert db.get(Portfolio, portfolio_id).version == starting_version
        ending_entries = list(db.scalars(select(LedgerEntry).where(LedgerEntry.portfolio_id == portfolio_id)))
        assert [entry.id for entry in ending_entries] == [entry.id for entry in starting_entries]


def test_simulation_mutations_require_csrf_and_jobs_are_bound_to_portfolio(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Simulation owner")
    other_portfolio_id = create_portfolio(client, auth_headers, "Other portfolio")
    valuation = _create_funded_valuation(client, auth_headers, portfolio_id)
    request = {
        "valuation_id": valuation["id"],
        "kind": "purchase",
        "instrument": "ATLS",
        "quantity": "1",
        "fees": "0",
    }
    no_csrf = client.post(
        f"/api/v1/portfolios/{portfolio_id}/simulations",
        headers={"Idempotency-Key": "simulation-no-csrf"},
        json=request,
    )
    assert no_csrf.status_code == 403
    submitted = client.post(
        f"/api/v1/portfolios/{portfolio_id}/simulations",
        headers={**auth_headers, "Idempotency-Key": "simulation-scoped"},
        json=request,
    )
    assert submitted.status_code == 202, submitted.text
    job_id = submitted.json()["id"]
    hidden = client.get(f"/api/v1/portfolios/{other_portfolio_id}/simulations/{job_id}")
    assert hidden.status_code == 404
    hidden_valuation = client.post(
        f"/api/v1/portfolios/{other_portfolio_id}/simulations",
        headers={**auth_headers, "Idempotency-Key": "simulation-wrong-portfolio"},
        json=request,
    )
    assert hidden_valuation.status_code == 404
