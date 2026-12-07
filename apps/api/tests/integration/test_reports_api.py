import hashlib
import json
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from sqlalchemy import delete
from sqlalchemy import select

from conftest import create_portfolio

from app.database import SessionLocal
from app.models import AnalyticsJob, AuditEvent, DbSession, Membership, Organization, OutboxEvent, PriceObservation, User
from app.security import token_hash
from app.simulations import process_analytics_job


AS_OF = datetime(2026, 12, 5, 21, 5, tzinfo=timezone.utc)


@pytest.fixture
def report_price_revision_cleanup():
    with SessionLocal.begin() as db:
        db.execute(delete(PriceObservation).where(PriceObservation.source == "Revised test observation"))
    yield
    with SessionLocal.begin() as db:
        db.execute(delete(PriceObservation).where(PriceObservation.source == "Revised test observation"))


def _completed_simulation(client, headers, portfolio_id: str) -> dict:
    deposit = client.post(
        f"/api/v1/portfolios/{portfolio_id}/entries",
        headers={**headers, "Idempotency-Key": "report-source-deposit"},
        json={"kind": "deposit", "currency": "BRL", "amount": "1000.00", "effective_at": "2026-12-05T20:00:00Z"},
    )
    assert deposit.status_code == 201, deposit.text
    valuation = client.post(
        f"/api/v1/portfolios/{portfolio_id}/valuations",
        headers=headers,
        json={"valuation_at": AS_OF.isoformat(), "knowledge_cutoff": datetime.now(timezone.utc).isoformat()},
    )
    assert valuation.status_code == 201, valuation.text
    submitted = client.post(
        f"/api/v1/portfolios/{portfolio_id}/simulations",
        headers={**headers, "Idempotency-Key": "report-source-simulation"},
        json={
            "valuation_id": valuation.json()["id"],
            "kind": "purchase",
            "instrument": "ATLS",
            "quantity": "1",
            "fees": "2.00",
        },
    )
    assert submitted.status_code == 202, submitted.text
    job = submitted.json()
    with SessionLocal() as db:
        source = db.get(AnalyticsJob, job["id"])
        assert source is not None
        attempt_id = source.current_attempt_id
    assert process_analytics_job(job["id"], attempt_id)["status"] == "completed"
    return client.get(f"/api/v1/portfolios/{portfolio_id}/simulations/{job['id']}").json()


def test_report_reproduces_frozen_simulation_and_download_is_portfolio_authorized(identity, auth_headers, monkeypatch, report_price_revision_cleanup):
    artifacts: dict[str, bytes] = {}
    monkeypatch.setattr("app.storage.put_upload", lambda key, data, content_type: artifacts.__setitem__(key, data))
    monkeypatch.setattr("app.main.get_object_bytes", lambda key: artifacts[key])
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Report portfolio")
    simulation = _completed_simulation(client, auth_headers, portfolio_id)
    missing_csrf = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={"Idempotency-Key": "scenario-report-no-csrf"},
        json={"simulation_job_id": simulation["id"]},
    )
    assert missing_csrf.status_code == 403

    # A market revision made after the simulation cannot replace its frozen source.
    source_observation_id = simulation["input_manifest"]["scenario"]["price_observation"]["id"]
    with SessionLocal.begin() as db:
        source_observation = db.get(PriceObservation, source_observation_id)
        assert source_observation is not None
        revised = PriceObservation(
            instrument=source_observation.instrument,
            price=source_observation.price + 1,
            currency=source_observation.currency,
            source="Revised test observation",
            reference_date=source_observation.reference_date,
            version=source_observation.version + 1,
            quality="fictional",
            created_at=datetime.now(timezone.utc),
        )
        db.add(revised)

    report_response = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "scenario-report-v1"},
        json={"simulation_job_id": simulation["id"]},
    )
    assert report_response.status_code == 202, report_response.text
    report = report_response.json()
    assert report["status"] == "queued"
    assert report["kind"] == "report"
    assert report["input_manifest"]["manifest"]["portfolio_revision"] == simulation["input_manifest"]["portfolio_version"]
    assert report["input_manifest"]["manifest"]["period"]["type"] == "valuation_instant"
    assert report["input_manifest"]["manifest"]["source_simulation_id"] == simulation["id"]
    assert report["input_manifest"]["manifest"]["simulation_input_manifest"] == simulation["input_manifest"]
    assert report["input_manifest"]["manifest"]["calculation_version"] == "simulation-scenario-report-v1"
    assert report["input_manifest"]["manifest"]["source_calculation_version"] == simulation["input_manifest"]["calculation_version"]
    assert report["input_manifest"]["manifest"]["sources"]["prices"][0]["id"] == source_observation_id
    assert report["input_manifest"]["manifest"]["sources"]["prices"][0]["version"] == simulation["input_manifest"]["scenario"]["price_observation"]["version"]
    assert report["input_manifest"]["manifest"]["simulation_result"] == simulation["result"]

    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report["id"])
        assert job is not None
        first_attempt = job.current_attempt_id
    assert process_analytics_job(report["id"], first_attempt)["status"] == "completed"
    ready = client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report['id']}")
    assert ready.status_code == 200, ready.text
    ready_body = ready.json()
    assert ready_body["status"] == "completed"
    assert ready_body["expires_at"] is None
    assert ready_body["result"]["manifest_sha256"] == report["input_manifest"]["manifest_sha256"]
    assert ready_body["artifact_sha256"] == ready_body["result"]["artifact_sha256"]

    download = client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report['id']}/download")
    assert download.status_code == 200, download.text
    assert download.headers["cache-control"] == "no-store"
    artifact = download.content
    assert hashlib.sha256(artifact).hexdigest() == ready_body["artifact_sha256"]
    artifact_json = json.loads(artifact)
    assert artifact_json["report_type"] == "simulation_scenario"
    assert artifact_json["manifest"] == report["input_manifest"]["manifest"]
    assert artifact_json["manifest_sha256"] == report["input_manifest"]["manifest_sha256"]

    replayed = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "scenario-report-v1"},
        json={"simulation_job_id": simulation["id"]},
    )
    assert replayed.status_code == 200, replayed.text
    assert replayed.json()["id"] == report["id"]
    assert replayed.json()["replayed"] is True

    revised_portfolio_id = create_portfolio(client, auth_headers, "Revised report source")
    revised_simulation = _completed_simulation(client, auth_headers, revised_portfolio_id)
    assert revised_simulation["input_manifest"]["scenario"]["price_observation"]["version"] == 10000
    revised_report_response = client.post(
        f"/api/v1/portfolios/{revised_portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "scenario-report-v2"},
        json={"simulation_job_id": revised_simulation["id"]},
    )
    assert revised_report_response.status_code == 202, revised_report_response.text
    revised_report = revised_report_response.json()
    assert revised_report["id"] != report["id"]
    assert revised_report["input_manifest"]["manifest_sha256"] != report["input_manifest"]["manifest_sha256"]
    assert revised_report["input_manifest"]["manifest"]["sources"]["prices"][0]["version"] == 10000

    other_portfolio_id = create_portfolio(client, auth_headers, "Report boundary")
    hidden_status = client.get(f"/api/v1/portfolios/{other_portfolio_id}/reports/{report['id']}")
    hidden_download = client.get(f"/api/v1/portfolios/{other_portfolio_id}/reports/{report['id']}/download")
    assert hidden_status.status_code == 404
    assert hidden_download.status_code == 404

    other_token = f"other-org-report-session-{uuid4().hex}"
    with SessionLocal.begin() as db:
        organization = Organization(slug=f"report-other-org-{uuid4().hex}", name="Other Organization")
        user = User(
            oidc_subject=f"report-other-subject-{uuid4().hex}",
            email=f"report-other-{uuid4().hex}@example.test",
            display_name="Other Organization User",
        )
        db.add_all([organization, user])
        db.flush()
        db.add_all([
            Membership(organization_id=organization.id, user_id=user.id, role="analyst", active=True),
            DbSession(token_hash=token_hash(other_token), user_id=user.id, expires_at=datetime.now(timezone.utc) + timedelta(hours=1)),
        ])
    client.cookies.set("atlas_session", other_token)
    cross_org_status = client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report['id']}")
    cross_org_download = client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report['id']}/download")
    assert cross_org_status.status_code == 404
    assert cross_org_download.status_code == 404
    with SessionLocal() as db:
        stored_job = db.get(AnalyticsJob, report["id"])
        assert stored_job is not None
        assert stored_job.artifact_key not in ready.text
        actions = list(db.scalars(select(AuditEvent.action).where(AuditEvent.resource_id == report["id"])))
        assert "report.submitted" in actions
        assert "report.replayed" in actions


def test_report_retry_keeps_manifest_and_only_current_attempt_publishes(identity, auth_headers, monkeypatch):
    artifacts: dict[str, bytes] = {}
    monkeypatch.setattr("app.storage.put_upload", lambda key, data, content_type: artifacts.__setitem__(key, data))
    monkeypatch.setattr("app.main.get_object_bytes", lambda key: artifacts[key])
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Retry report portfolio")
    simulation = _completed_simulation(client, auth_headers, portfolio_id)
    submitted = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "retry-report-v1"},
        json={"simulation_job_id": simulation["id"]},
    )
    assert submitted.status_code == 202, submitted.text
    report_id = submitted.json()["id"]
    original_manifest = submitted.json()["input_manifest"]
    with SessionLocal.begin() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None
        job.status = "failed"
        job.failure_code = "report_processing_error"
        failed_attempt = job.current_attempt_id

    missing_csrf = client.post(f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}/retry")
    assert missing_csrf.status_code == 403

    retried = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}/retry",
        headers=auth_headers,
    )
    assert retried.status_code == 202, retried.text
    assert retried.json()["input_manifest"] == original_manifest
    assert retried.json()["status"] == "queued"
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None
        retry_attempt = job.current_attempt_id
        events = list(db.scalars(select(OutboxEvent).where(OutboxEvent.aggregate_id == report_id)))
    assert retry_attempt != failed_attempt
    assert len(events) == 2
    assert process_analytics_job(report_id, failed_attempt)["status"] == "not_claimed"
    assert process_analytics_job(report_id, retry_attempt)["status"] == "completed"

    ready = client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}").json()
    assert ready["status"] == "completed"
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None
        assert job.input_manifest == original_manifest
        assert job.artifact_key.endswith(f"/{retry_attempt}.json")
        assert job.artifact_sha256 == hashlib.sha256(artifacts[job.artifact_key]).hexdigest()


def test_expired_report_has_explicit_status_and_no_download(identity, auth_headers, monkeypatch):
    artifacts: dict[str, bytes] = {}
    monkeypatch.setattr("app.storage.put_upload", lambda key, data, content_type: artifacts.__setitem__(key, data))
    monkeypatch.setattr("app.main.get_object_bytes", lambda key: artifacts[key])
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Expired report portfolio")
    simulation = _completed_simulation(client, auth_headers, portfolio_id)
    submitted = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "expired-report-v1"},
        json={"simulation_job_id": simulation["id"]},
    )
    assert submitted.status_code == 202, submitted.text
    report_id = submitted.json()["id"]
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None
        attempt_id = job.current_attempt_id
    assert process_analytics_job(report_id, attempt_id)["status"] == "completed"
    with SessionLocal.begin() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None
        job.expires_at = datetime(2000, 1, 1, tzinfo=timezone.utc)
    status_response = client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}")
    assert status_response.status_code == 200
    assert status_response.json()["status"] == "expired"
    download = client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}/download")
    assert download.status_code == 410
