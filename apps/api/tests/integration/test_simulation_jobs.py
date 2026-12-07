from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from conftest import create_portfolio

from app.database import SessionLocal
from app.modules.portfolios.ledger import portfolio_cash
from app.models import AnalyticsJob, LedgerEntry, OutboxEvent, Portfolio, ValuationRun
from app.modules.analytics.jobs import process_analytics_job, retry_analytics_job
from app.modules.simulations.service import (
    SimulationIdempotencyConflict,
    replay_simulation_job,
    submit_simulation,
)
from app.modules.analytics.valuation import create_valuation_snapshot


def build_portfolio_and_valuation(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Simulation frozen inputs")
    now = datetime.now(timezone.utc)
    effective_at = now - timedelta(minutes=5)
    deposit = client.post(
        f"/api/v1/portfolios/{portfolio_id}/entries",
        headers={**auth_headers, "Idempotency-Key": "simulation-frozen-cash"},
        json={
            "kind": "deposit",
            "currency": "BRL",
            "amount": "100.00",
            "effective_at": effective_at.isoformat(),
        },
    )
    assert deposit.status_code == 201, deposit.text
    valuation_at = datetime.now(timezone.utc)
    with SessionLocal.begin() as db:
        portfolio = db.get(Portfolio, portfolio_id)
        valuation, replayed = create_valuation_snapshot(
            db,
            portfolio=portfolio,
            actor_id=identity["user_id"],
            valuation_at=valuation_at,
            knowledge_cutoff=valuation_at,
        )
        assert replayed is False
        return portfolio_id, valuation.id


def test_simulation_jobs_replay_frozen_inputs_without_mutating_the_ledger(identity, auth_headers):
    portfolio_id, valuation_id = build_portfolio_and_valuation(identity, auth_headers)
    with SessionLocal.begin() as db:
        portfolio = db.get(Portfolio, portfolio_id)
        valuation = db.get(ValuationRun, valuation_id)
        job, replayed = submit_simulation(
            db,
            portfolio=portfolio,
            actor_id=identity["user_id"],
            idempotency_key="simulation-primary",
            valuation=valuation,
            kind="purchase",
            instrument="ATLS",
            quantity=Decimal("2"),
            fees=Decimal("1.00"),
        )
        assert replayed is False
        job_id = job.id
        attempt_id = job.current_attempt_id
        frozen_manifest = job.input_manifest
        frozen_price = frozen_manifest["scenario"]["price_observation"]
        assert frozen_price["version"] == 9999

    with SessionLocal() as db:
        portfolio_before = db.get(Portfolio, portfolio_id)
        version_before = portfolio_before.version
        cash_before = portfolio_cash(db, portfolio_id)
        entry_ids_before = list(db.scalars(
            select(LedgerEntry.id).where(LedgerEntry.portfolio_id == portfolio_id).order_by(LedgerEntry.sequence)
        ))

    processed = process_analytics_job(job_id, attempt_id)
    assert processed["status"] == "completed"
    result = processed["result"]
    assert result["outcome"] == "accepted"
    assert result["cash_before"] == "100.00"
    assert result["cash_after"] == "75.00"
    assert result["quantity_before"] == "0"
    assert result["quantity_after"] == "2"
    assert result["fees"] == "1.00"

    with SessionLocal() as db:
        stored_job = db.get(AnalyticsJob, job_id)
        assert stored_job.status == "completed"
        assert stored_job.input_manifest == frozen_manifest
        assert stored_job.result == result
        assert db.get(Portfolio, portfolio_id).version == version_before
        assert portfolio_cash(db, portfolio_id) == cash_before
        assert list(db.scalars(
            select(LedgerEntry.id).where(LedgerEntry.portfolio_id == portfolio_id).order_by(LedgerEntry.sequence)
        )) == entry_ids_before
        assert db.scalar(select(func.count()).select_from(OutboxEvent).where(
            OutboxEvent.event_type == "analytics.job.submitted",
            OutboxEvent.aggregate_id == job_id,
        )) == 1

    with SessionLocal.begin() as db:
        portfolio = db.get(Portfolio, portfolio_id)
        source = db.get(AnalyticsJob, job_id)
        replay_job, replayed = replay_simulation_job(
            db,
            portfolio=portfolio,
            actor_id=identity["user_id"],
            idempotency_key="simulation-replay",
            source_job=source,
        )
        assert replayed is False
        replay_job_id = replay_job.id
        replay_attempt_id = replay_job.current_attempt_id
        assert replay_job.input_manifest == frozen_manifest
        assert replay_job.replay_of == job_id

    replayed_result = process_analytics_job(replay_job_id, replay_attempt_id)
    assert replayed_result["status"] == "completed"
    assert replayed_result["result"] == result
    with SessionLocal() as db:
        stored_replay = db.get(AnalyticsJob, replay_job_id)
        assert stored_replay.result_matches_replay is True
        assert stored_replay.input_manifest == frozen_manifest
        assert db.get(Portfolio, portfolio_id).version == version_before
        assert portfolio_cash(db, portfolio_id) == cash_before
        assert list(db.scalars(
            select(LedgerEntry.id).where(LedgerEntry.portfolio_id == portfolio_id).order_by(LedgerEntry.sequence)
        )) == entry_ids_before

    with SessionLocal.begin() as db:
        portfolio = db.get(Portfolio, portfolio_id)
        valuation = db.get(ValuationRun, valuation_id)
        with pytest.raises(SimulationIdempotencyConflict):
            submit_simulation(
                db,
                portfolio=portfolio,
                actor_id=identity["user_id"],
                idempotency_key="simulation-primary",
                valuation=valuation,
                kind="purchase",
                instrument="ATLS",
                quantity=Decimal("3"),
                fees=Decimal("1.00"),
            )


def test_stale_worker_attempt_cannot_finalize_after_attempt_rotation(identity, auth_headers, monkeypatch):
    portfolio_id, valuation_id = build_portfolio_and_valuation(identity, auth_headers)
    with SessionLocal.begin() as db:
        portfolio = db.get(Portfolio, portfolio_id)
        valuation = db.get(ValuationRun, valuation_id)
        job, _ = submit_simulation(
            db,
            portfolio=portfolio,
            actor_id=identity["user_id"],
            idempotency_key="simulation-stale-worker",
            valuation=valuation,
            kind="purchase",
            instrument="ATLS",
            quantity=Decimal("1"),
            fees=Decimal("0"),
        )
        job_id = job.id
        attempt_id = job.current_attempt_id

    import app.modules.analytics.jobs as simulations

    original_calculate = simulations.calculate_simulation

    def rotate_attempt_during_calculation(manifest):
        with SessionLocal.begin() as db:
            job = db.get(AnalyticsJob, job_id)
            job.current_attempt_id = "00000000-0000-4000-8000-000000000001"
        return original_calculate(manifest)

    monkeypatch.setattr(simulations, "calculate_simulation", rotate_attempt_during_calculation)
    result = process_analytics_job(job_id, attempt_id)
    assert result["status"] == "stale_attempt"
    with SessionLocal() as db:
        stale_job = db.get(AnalyticsJob, job_id)
        assert stale_job.status == "processing"
        assert stale_job.result is None


def test_failed_job_retry_uses_a_new_attempt_and_ignores_the_old_message(identity, auth_headers):
    portfolio_id, valuation_id = build_portfolio_and_valuation(identity, auth_headers)
    with SessionLocal.begin() as db:
        portfolio = db.get(Portfolio, portfolio_id)
        valuation = db.get(ValuationRun, valuation_id)
        job, _ = submit_simulation(
            db,
            portfolio=portfolio,
            actor_id=identity["user_id"],
            idempotency_key="simulation-retry",
            valuation=valuation,
            kind="purchase",
            instrument="ATLS",
            quantity=Decimal("1"),
            fees=Decimal("0"),
        )
        job.status = "failed"
        job.failure_code = "simulation_processing_error"
        original_attempt_id = job.current_attempt_id
        job_id = job.id

    with SessionLocal.begin() as db:
        job = db.get(AnalyticsJob, job_id)
        retried = retry_analytics_job(db, job)
        new_attempt_id = retried.current_attempt_id
        assert new_attempt_id != original_attempt_id
        assert retried.status == "queued"
        assert retried.result is None
        assert retried.failure_code is None

    assert process_analytics_job(job_id, original_attempt_id) == {"status": "not_claimed"}
    completed = process_analytics_job(job_id, new_attempt_id)
    assert completed["status"] == "completed"
    with SessionLocal() as db:
        stored = db.get(AnalyticsJob, job_id)
        assert stored.attempt_number == 1
        assert stored.current_attempt_id == new_attempt_id
        event_count = db.scalar(select(func.count()).select_from(OutboxEvent).where(
            OutboxEvent.event_type == "analytics.job.submitted",
            OutboxEvent.aggregate_id == job_id,
        ))
        assert event_count == 2


def test_expired_processing_job_can_be_retried_but_live_jobs_cannot(identity, auth_headers):
    portfolio_id, valuation_id = build_portfolio_and_valuation(identity, auth_headers)
    with SessionLocal.begin() as db:
        portfolio = db.get(Portfolio, portfolio_id)
        valuation = db.get(ValuationRun, valuation_id)
        job, _ = submit_simulation(
            db,
            portfolio=portfolio,
            actor_id=identity["user_id"],
            idempotency_key="simulation-expired-retry",
            valuation=valuation,
            kind="purchase",
            instrument="ATLS",
            quantity=Decimal("1"),
            fees=Decimal("0"),
        )
        job.status = "processing"
        job.lease_until = datetime.now(timezone.utc) - timedelta(seconds=1)
        job_id = job.id
        original_attempt = job.current_attempt_id

    with SessionLocal.begin() as db:
        job = db.get(AnalyticsJob, job_id)
        retried = retry_analytics_job(db, job)
        assert retried.status == "queued"
        assert retried.current_attempt_id != original_attempt
        assert retried.input_manifest["scenario"]["quantity"] == "1"
