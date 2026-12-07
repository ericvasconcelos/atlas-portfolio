import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from threading import Event
from uuid import uuid4

import pytest
from sqlalchemy import delete
from sqlalchemy import select
from botocore.exceptions import ClientError

from conftest import create_portfolio

from app.database import SessionLocal
from app.models import AnalyticsJob, AuditEvent, DbSession, ImportBatch, Membership, Organization, OutboxEvent, PriceObservation, User
from app.modules.reports.cleanup import cleanup_expired_report_artifacts
from app.modules.identity.session import token_hash
from app.modules.analytics.jobs import process_analytics_job
from app.storage import get_object_bytes, put_upload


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
    monkeypatch.setattr("app.modules.reports.router.get_object_bytes", lambda key: artifacts[key])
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
    monkeypatch.setattr("app.modules.reports.router.get_object_bytes", lambda key: artifacts[key])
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
    assert process_analytics_job(report_id, failed_attempt)["status"] == "not_claimed"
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
    monkeypatch.setattr("app.modules.reports.router.get_object_bytes", lambda key: artifacts[key])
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


def test_legacy_queued_report_does_not_join_policy_after_activation(identity, auth_headers, monkeypatch):
    artifacts: dict[str, bytes] = {}
    monkeypatch.setattr("app.storage.put_upload", lambda key, data, content_type: artifacts.__setitem__(key, data))
    monkeypatch.delenv("REPORT_RETENTION_DAYS", raising=False)
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Legacy report portfolio")
    simulation = _completed_simulation(client, auth_headers, portfolio_id)
    submitted = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "legacy-report-policy"},
        json={"simulation_job_id": simulation["id"]},
    )
    assert submitted.status_code == 202, submitted.text
    report_id = submitted.json()["id"]
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None and job.retention_days is None
        attempt_id = job.current_attempt_id

    # Activating the setting after submission must not retroactively enroll a legacy job.
    monkeypatch.setenv("REPORT_RETENTION_DAYS", "30")
    assert process_analytics_job(report_id, attempt_id)["status"] == "completed"
    ready = client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}")
    assert ready.status_code == 200
    assert ready.json()["expires_at"] is None

    replay = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "legacy-report-policy"},
        json={"simulation_job_id": simulation["id"]},
    )
    assert replay.status_code == 200
    assert replay.json()["id"] == report_id
    assert replay.json()["expires_at"] is None


def test_retention_snapshot_survives_retry_replay_and_exact_utc_boundary(identity, auth_headers, monkeypatch):
    artifacts: dict[str, bytes] = {}
    monkeypatch.setattr("app.storage.put_upload", lambda key, data, content_type: artifacts.__setitem__(key, data))
    monkeypatch.setattr("app.modules.reports.router.get_object_bytes", lambda key: artifacts[key])
    monkeypatch.setenv("REPORT_RETENTION_DAYS", "2")
    finalized_at = datetime(2026, 12, 7, 12, 0, tzinfo=timezone.utc)
    monkeypatch.setattr("app.modules.analytics.jobs.utcnow", lambda: finalized_at)
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Enrolled report portfolio")
    simulation = _completed_simulation(client, auth_headers, portfolio_id)
    submitted = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "enrolled-report-policy"},
        json={"simulation_job_id": simulation["id"]},
    )
    assert submitted.status_code == 202, submitted.text
    report_id = submitted.json()["id"]
    original_manifest = submitted.json()["input_manifest"]
    with SessionLocal.begin() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None
        assert job.retention_days == 2
        job.status = "failed"
        job.failure_code = "report_processing_error"
        failed_attempt = job.current_attempt_id

    monkeypatch.setenv("REPORT_RETENTION_DAYS", "30")
    retried = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}/retry",
        headers=auth_headers,
    )
    assert retried.status_code == 202, retried.text
    assert retried.json()["input_manifest"] == original_manifest
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None
        attempt_id = job.current_attempt_id
    assert attempt_id != failed_attempt
    assert process_analytics_job(report_id, attempt_id)["status"] == "completed"

    expires_at = finalized_at + timedelta(days=2)
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None
        assert job.retention_days == 2
        assert job.expires_at == expires_at
        artifact_key = job.artifact_key
    assert artifact_key is not None

    replay = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "enrolled-report-policy"},
        json={"simulation_job_id": simulation["id"]},
    )
    assert replay.status_code == 200
    assert replay.json()["expires_at"] == expires_at.isoformat()

    monkeypatch.setattr("app.modules.reports.service.utcnow", lambda: expires_at - timedelta(microseconds=1))
    before = client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}")
    assert before.json()["status"] == "completed"
    assert client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}/download").status_code == 200

    monkeypatch.setattr("app.modules.reports.service.utcnow", lambda: expires_at)
    at_deadline = client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}")
    assert at_deadline.json()["status"] == "expired"
    assert client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}/download").status_code == 410
    expired_replay = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "enrolled-report-policy"},
        json={"simulation_job_id": simulation["id"]},
    )
    assert expired_replay.status_code == 200
    assert expired_replay.json()["status"] == "expired"
    assert expired_replay.json()["expires_at"] == expires_at.isoformat()

    monkeypatch.setattr("app.modules.reports.service.utcnow", lambda: expires_at + timedelta(microseconds=1))
    after_deadline = client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}/download")
    assert after_deadline.status_code == 410

    # Regeneration makes a new artifact from the unchanged frozen simulation manifest.
    regenerated_at = finalized_at + timedelta(days=3)
    monkeypatch.setattr("app.modules.analytics.jobs.utcnow", lambda: regenerated_at)
    monkeypatch.setenv("REPORT_RETENTION_DAYS", "2")
    regenerated = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "enrolled-report-regenerated"},
        json={"simulation_job_id": simulation["id"]},
    )
    assert regenerated.status_code == 202
    assert regenerated.json()["id"] != report_id
    assert regenerated.json()["input_manifest"] == original_manifest
    regenerated_id = regenerated.json()["id"]
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, regenerated_id)
        assert job is not None
        regenerated_attempt = job.current_attempt_id
    assert process_analytics_job(regenerated_id, regenerated_attempt)["status"] == "completed"
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, regenerated_id)
        assert job is not None
        assert job.expires_at == regenerated_at + timedelta(days=2)
        regenerated_key = job.artifact_key
    assert regenerated_key is not None
    assert artifacts[regenerated_key] == artifacts[artifact_key]


def test_expired_report_cleanup_dry_run_and_isolated_storage(identity, auth_headers, monkeypatch):
    monkeypatch.setenv("REPORT_RETENTION_DAYS", "1")
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Cleanup report portfolio")
    simulation = _completed_simulation(client, auth_headers, portfolio_id)
    submitted = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "cleanup-report-policy"},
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
        assert job is not None and job.artifact_key is not None
        job.expires_at = datetime(2000, 1, 1, tzinfo=timezone.utc)
        artifact_key = job.artifact_key
        frozen_manifest = job.input_manifest
        frozen_checksum = job.artifact_sha256
        frozen_result = job.result
    assert artifact_key is not None
    missing_object_report_id = str(uuid4())
    missing_object_key = f"reports/{identity['organization_id']}/{portfolio_id}/already-absent.json"
    original_bytes = get_object_bytes(artifact_key)
    csv_key = f"{identity['organization_id']}/{portfolio_id}/retention-fixture/retention-fixture.csv"
    csv_bytes = b"symbol,quantity\nATLS,1\n"
    put_upload(csv_key, csv_bytes, "text/csv")

    # Additional expired records prove legacy reports and non-report jobs are excluded.
    with SessionLocal.begin() as db:
        original = db.get(AnalyticsJob, report_id)
        assert original is not None
        db.add_all([
            AnalyticsJob(
                id=missing_object_report_id,
                organization_id=original.organization_id,
                portfolio_id=original.portfolio_id,
                actor_id=original.actor_id,
                kind="report",
                idempotency_key="cleanup-already-absent-object",
                request_hash="d" * 64,
                status="completed",
                current_attempt_id=str(uuid4()),
                attempt_number=1,
                input_manifest=frozen_manifest,
                result=frozen_result,
                artifact_key=missing_object_key,
                artifact_sha256=frozen_checksum,
                retention_days=1,
                expires_at=datetime(2000, 1, 1, tzinfo=timezone.utc),
            ),
            AnalyticsJob(
                organization_id=original.organization_id,
                portfolio_id=original.portfolio_id,
                actor_id=original.actor_id,
                kind="report",
                idempotency_key="cleanup-legacy-excluded",
                request_hash="a" * 64,
                status="completed",
                current_attempt_id=str(uuid4()),
                attempt_number=1,
                input_manifest=frozen_manifest,
                result=frozen_result,
                artifact_key="legacy-keep.json",
                artifact_sha256=frozen_checksum,
                retention_days=None,
                expires_at=datetime(2000, 1, 1, tzinfo=timezone.utc),
            ),
            AnalyticsJob(
                organization_id=original.organization_id,
                portfolio_id=original.portfolio_id,
                actor_id=original.actor_id,
                kind="simulation",
                idempotency_key="cleanup-simulation-excluded",
                request_hash="b" * 64,
                status="completed",
                current_attempt_id=str(uuid4()),
                attempt_number=1,
                input_manifest=frozen_manifest,
                result=frozen_result,
                artifact_key="simulation-keep.json",
                artifact_sha256=frozen_checksum,
                retention_days=1,
                expires_at=datetime(2000, 1, 1, tzinfo=timezone.utc),
            ),
            AnalyticsJob(
                organization_id=original.organization_id,
                portfolio_id=original.portfolio_id,
                actor_id=original.actor_id,
                kind="report",
                idempotency_key="cleanup-active-excluded",
                request_hash="c" * 64,
                status="completed",
                current_attempt_id=str(uuid4()),
                attempt_number=1,
                input_manifest=frozen_manifest,
                result=frozen_result,
                artifact_key=f"reports/{original.organization_id}/{original.portfolio_id}/active.json",
                artifact_sha256=frozen_checksum,
                retention_days=1,
                expires_at=datetime(2099, 1, 1, tzinfo=timezone.utc),
            ),
        ])

    active_key = f"reports/{identity['organization_id']}/{portfolio_id}/active.json"
    put_upload(active_key, b"active report", "application/json")
    with pytest.raises(ClientError):
        get_object_bytes(missing_object_key)

    dry_run = cleanup_expired_report_artifacts(dry_run=True, batch_size=10, portfolio_id=portfolio_id)
    assert dry_run == {"candidates": 2, "cleared": 0, "skipped": 0, "failed": 0}
    assert get_object_bytes(artifact_key) == original_bytes
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None and job.artifact_key == artifact_key

    result = cleanup_expired_report_artifacts(dry_run=False, batch_size=10, portfolio_id=portfolio_id)
    assert result == {"candidates": 2, "cleared": 2, "skipped": 0, "failed": 0}
    with pytest.raises(ClientError):
        get_object_bytes(artifact_key)
    with pytest.raises(ClientError):
        get_object_bytes(missing_object_key)
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None
        assert job.artifact_key is None
        assert job.input_manifest == frozen_manifest
        assert job.artifact_sha256 == frozen_checksum
        assert job.result == frozen_result
    assert client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}").json()["status"] == "expired"
    assert client.get(f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}/download").status_code == 410
    assert cleanup_expired_report_artifacts(dry_run=False, batch_size=10, portfolio_id=portfolio_id)["candidates"] == 0
    with SessionLocal() as db:
        retained = list(db.scalars(select(AnalyticsJob).where(
            AnalyticsJob.portfolio_id == portfolio_id,
            AnalyticsJob.id != report_id,
        )))
        assert {
            "legacy-keep.json",
            "simulation-keep.json",
            active_key,
        }.issubset({job.artifact_key for job in retained})
    assert get_object_bytes(active_key) == b"active report"
    assert get_object_bytes(csv_key) == csv_bytes


def test_cleanup_storage_failure_keeps_reference_for_retry(identity, auth_headers, monkeypatch):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Cleanup retry portfolio")
    simulation = _completed_simulation(client, auth_headers, portfolio_id)
    monkeypatch.setenv("REPORT_RETENTION_DAYS", "1")
    monkeypatch.setattr("app.storage.put_upload", lambda key, data, content_type: None)
    submitted = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "cleanup-failure-policy"},
        json={"simulation_job_id": simulation["id"]},
    )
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
        artifact_key = job.artifact_key

    monkeypatch.setattr("app.modules.reports.cleanup.delete_object", lambda key: (_ for _ in ()).throw(ConnectionError("temporary")))
    failed = cleanup_expired_report_artifacts(dry_run=False, portfolio_id=portfolio_id)
    assert failed["failed"] == 1
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None and job.artifact_key == artifact_key

    monkeypatch.setattr("app.modules.reports.cleanup.delete_object", lambda key: None)
    retried = cleanup_expired_report_artifacts(dry_run=False, portfolio_id=portfolio_id)
    assert retried["cleared"] == 1
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None and job.artifact_key is None


def test_download_lock_prevents_cleanup_race(identity, auth_headers, monkeypatch):
    artifacts: dict[str, bytes] = {}
    read_started = Event()
    finish_read = Event()
    monkeypatch.setattr("app.storage.put_upload", lambda key, data, content_type: artifacts.__setitem__(key, data))
    monkeypatch.setattr("app.modules.reports.router.get_object_bytes", lambda key: (read_started.set(), finish_read.wait(5), artifacts[key])[2])
    monkeypatch.setattr("app.modules.reports.cleanup.delete_object", lambda key: artifacts.pop(key, None))
    monkeypatch.setenv("REPORT_RETENTION_DAYS", "1")
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Report download race portfolio")
    simulation = _completed_simulation(client, auth_headers, portfolio_id)
    submitted = client.post(
        f"/api/v1/portfolios/{portfolio_id}/reports",
        headers={**auth_headers, "Idempotency-Key": "report-download-race"},
        json={"simulation_job_id": simulation["id"]},
    )
    report_id = submitted.json()["id"]
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None
        attempt_id = job.current_attempt_id
    assert process_analytics_job(report_id, attempt_id)["status"] == "completed"
    with SessionLocal() as db:
        job = db.get(AnalyticsJob, report_id)
        assert job is not None and job.expires_at is not None
        expiration = job.expires_at

    with ThreadPoolExecutor(max_workers=1) as executor:
        pending_download = executor.submit(
            client.get,
            f"/api/v1/portfolios/{portfolio_id}/reports/{report_id}/download",
        )
        assert read_started.wait(5)
        cleanup = cleanup_expired_report_artifacts(now=expiration, dry_run=False, portfolio_id=portfolio_id)
        assert cleanup["candidates"] == 1
        assert cleanup["skipped"] == 1
        finish_read.set()
        downloaded = pending_download.result(timeout=5)
    assert downloaded.status_code == 200
    assert cleanup_expired_report_artifacts(now=expiration, dry_run=False, portfolio_id=portfolio_id)["cleared"] == 1
