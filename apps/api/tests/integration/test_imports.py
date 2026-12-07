from datetime import datetime, timedelta, timezone
from uuid import uuid4

from conftest import create_portfolio

from app.database import SessionLocal
from app.models import DbSession, ImportBatch, Membership, Organization, PortfolioGrant, User
from app.modules.identity.session import token_hash


CSV_CONTENT = b"""external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees
deposit-a,deposit,BRL,2026-12-01T12:00:00Z,100,,,,0
deposit-b,deposit,BRL,2026-12-02T12:00:00Z,50,,,,0
deposit-c,deposit,BRL,2026-12-03T12:00:00Z,50,,,,0
"""


def create_preview(client, portfolio_id, csrf, content=CSV_CONTENT):
    return client.post(
        f"/api/v1/portfolios/{portfolio_id}/imports",
        headers={"X-CSRF-Token": csrf},
        data={"mapping_version": "canonical-csv-v1"},
        files={"file": ("statement.csv", content, "text/csv")},
    )


def confirm_preview(client, portfolio_id, details, headers):
    return client.post(
        f"/api/v1/portfolios/{portfolio_id}/imports/{details['id']}/confirm",
        headers=headers,
        json={
            "file_hash": details["file_hash"],
            "mapping_version": details["mapping_version"],
            "mapping_hash": details["mapping_hash"],
            "base_version": details["base_version"],
        },
    )


def test_preview_becomes_stale_when_portfolio_changes(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers)
    preview = create_preview(client, portfolio_id, identity["csrf"])
    assert preview.status_code == 201, preview.text
    details = preview.json()
    assert details["status"] == "preview"
    assert details["can_confirm"] is True
    assert details["can_resume"] is False
    assert details["row_count"] == 3
    assert all(not row["errors"] for row in details["rows"])

    changed = client.post(
        f"/api/v1/portfolios/{portfolio_id}/entries",
        headers={**auth_headers, "Idempotency-Key": "portfolio-changed"},
        json={"kind": "deposit", "currency": "BRL", "amount": "1"},
    )
    assert changed.status_code == 201
    confirm = client.post(
        f"/api/v1/portfolios/{portfolio_id}/imports/{details['id']}/confirm",
        headers=auth_headers,
        json={
            "file_hash": details["file_hash"],
            "mapping_version": details["mapping_version"],
            "mapping_hash": details["mapping_hash"],
            "base_version": details["base_version"],
        },
    )
    assert confirm.status_code == 409
    assert "new preview" in confirm.json()["detail"]


def test_import_resumes_after_two_rows_without_duplicate_effects(identity, auth_headers):
    from app.modules.imports.service import process_import_batch

    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Import recovery")
    details = create_preview(client, portfolio_id, identity["csrf"]).json()
    confirmed = client.post(
        f"/api/v1/portfolios/{portfolio_id}/imports/{details['id']}/confirm",
        headers=auth_headers,
        json={
            "file_hash": details["file_hash"],
            "mapping_version": details["mapping_version"],
            "mapping_hash": details["mapping_hash"],
            "base_version": details["base_version"],
        },
    )
    assert confirmed.status_code == 202

    stopped = process_import_batch(details["id"], stop_after=2)
    assert stopped == {"status": "queued", "processed": 2, "accepted": 2, "rejected": 0, "pending": 1}
    middle = client.get(f"/api/v1/portfolios/{portfolio_id}/imports/{details['id']}").json()
    assert middle["can_confirm"] is False
    assert middle["can_resume"] is True
    assert [row["status"] for row in middle["rows"]] == ["accepted", "accepted", "pending"]

    resume = client.post(f"/api/v1/portfolios/{portfolio_id}/imports/{details['id']}/resume", headers=auth_headers)
    assert resume.status_code == 202
    assert resume.json() == {"id": details["id"], "status": "queued"}

    resumed = process_import_batch(details["id"])
    assert resumed == {"status": "completed", "processed": 1, "accepted": 3, "rejected": 0, "pending": 0}
    repeated = process_import_batch(details["id"])
    assert repeated["processed"] == 0
    assert client.get(f"/api/v1/portfolios/{portfolio_id}/positions").json()["cash"] == "200.00"
    completed = client.get(f"/api/v1/portfolios/{portfolio_id}/imports/{details['id']}").json()
    assert completed["can_confirm"] is False
    assert completed["can_resume"] is False
    with SessionLocal() as db:
        batch = db.get(ImportBatch, details["id"])
        assert batch.status == "completed"


def test_preview_reports_invalid_and_duplicate_rows(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Invalid import rows")
    content = b"""external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees
duplicate,deposit,BRL,2026-12-01T12:00:00Z,,,,,,0
duplicate,deposit,BRL,2026-12-02T12:00:00Z,10,,,,0
"""
    preview = create_preview(client, portfolio_id, identity["csrf"], content)
    assert preview.status_code == 201, preview.text
    rows = preview.json()["rows"]
    assert rows[0]["status"] == "rejected"
    assert "Amount is required" in rows[0]["errors"]
    assert rows[1]["status"] == "rejected"
    assert "Duplicate external ID in this file" in rows[1]["errors"]


def test_import_reader_can_inspect_but_cannot_confirm_or_resume(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Shared import")
    details = create_preview(client, portfolio_id, identity["csrf"]).json()

    confirm = client.post(
        f"/api/v1/portfolios/{portfolio_id}/imports/{details['id']}/confirm",
        headers=auth_headers,
        json={
            "file_hash": details["file_hash"],
            "mapping_version": details["mapping_version"],
            "mapping_hash": details["mapping_hash"],
            "base_version": details["base_version"],
        },
    )
    assert confirm.status_code == 202, confirm.text

    reader_token = f"reader-session-{uuid4().hex}"
    with SessionLocal.begin() as db:
        reader = User(
            oidc_subject=f"reader-subject-{uuid4().hex}",
            email=f"reader-{uuid4().hex}@example.test",
            display_name="Import Reader",
        )
        db.add(reader)
        db.flush()
        db.add_all([
            Membership(organization_id=identity["organization_id"], user_id=reader.id, role="analyst", active=True),
            PortfolioGrant(portfolio_id=portfolio_id, user_id=reader.id, permission="reader"),
            DbSession(
                token_hash=token_hash(reader_token),
                user_id=reader.id,
                expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
            ),
        ])

    client.cookies.set("atlas_session", reader_token)
    reader_detail = client.get(f"/api/v1/portfolios/{portfolio_id}/imports/{details['id']}")
    assert reader_detail.status_code == 200, reader_detail.text
    assert reader_detail.json()["status"] == "queued"
    assert reader_detail.json()["can_confirm"] is False
    assert reader_detail.json()["can_resume"] is False
    reader_history = client.get(f"/api/v1/portfolios/{portfolio_id}/imports")
    assert reader_history.status_code == 200, reader_history.text
    reader_summary = next(item for item in reader_history.json()["items"] if item["id"] == details["id"])
    assert reader_summary["can_confirm"] is False
    assert reader_summary["can_resume"] is False

    reader_confirm = client.post(
        f"/api/v1/portfolios/{portfolio_id}/imports/{details['id']}/confirm",
        headers=auth_headers,
        json={
            "file_hash": details["file_hash"],
            "mapping_version": details["mapping_version"],
            "mapping_hash": details["mapping_hash"],
            "base_version": details["base_version"],
        },
    )
    assert reader_confirm.status_code == 404

    reader_resume = client.post(
        f"/api/v1/portfolios/{portfolio_id}/imports/{details['id']}/resume",
        headers=auth_headers,
    )
    assert reader_resume.status_code == 404


def test_import_history_uses_stable_offset_pages_and_safe_metadata(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Import history pages")
    previews = [create_preview(client, portfolio_id, identity["csrf"]).json() for _ in range(3)]
    now = datetime.now(timezone.utc)
    shared_timestamp = now - timedelta(days=1)
    with SessionLocal.begin() as db:
        db.get(ImportBatch, previews[0]["id"]).created_at = now - timedelta(days=3)
        db.get(ImportBatch, previews[1]["id"]).created_at = shared_timestamp
        db.get(ImportBatch, previews[2]["id"]).created_at = shared_timestamp

    history_url = f"/api/v1/portfolios/{portfolio_id}/imports"
    first_page_response = client.get(history_url, params={"limit": 2, "offset": 0})
    assert first_page_response.status_code == 200, first_page_response.text
    first_page = first_page_response.json()
    expected_latest = sorted([previews[1]["id"], previews[2]["id"]], reverse=True)
    assert [item["id"] for item in first_page["items"]] == expected_latest
    assert first_page["limit"] == 2
    assert first_page["offset"] == 0
    assert first_page["total"] == 3
    assert first_page["retention_policy"] == "until_portfolio_deletion"
    expected_summary_fields = {
        "id", "portfolio_id", "status", "row_count", "base_version", "accepted_count", "rejected_count",
        "pending_count", "created_at", "updated_at", "can_confirm", "can_resume",
    }
    assert all(set(item) == expected_summary_fields for item in first_page["items"])
    assert all(item["status"] == "preview" and item["can_confirm"] for item in first_page["items"])
    assert all(item["accepted_count"] == 0 and item["rejected_count"] == 0 and item["pending_count"] == 3 for item in first_page["items"])

    repeated_first_page = client.get(history_url, params={"limit": 2, "offset": 0}).json()
    assert [item["id"] for item in repeated_first_page["items"]] == [item["id"] for item in first_page["items"]]

    second_page_response = client.get(history_url, params={"limit": 2, "offset": 2})
    assert second_page_response.status_code == 200, second_page_response.text
    second_page = second_page_response.json()
    assert [item["id"] for item in second_page["items"]] == [previews[0]["id"]]
    assert second_page["offset"] == 2
    assert second_page["total"] == 3
    reopened = client.get(f"{history_url}/{previews[0]['id']}")
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["status"] == "preview"


def test_import_history_bounds_page_size_and_offset(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Bounded import history")
    history_url = f"/api/v1/portfolios/{portfolio_id}/imports"
    assert client.get(history_url, params={"limit": 101}).status_code == 422
    assert client.get(history_url, params={"offset": -1}).status_code == 422


def test_import_history_and_batch_details_are_isolated_between_organizations(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Private import history")
    details = create_preview(client, portfolio_id, identity["csrf"]).json()
    foreign_token = f"foreign-session-{uuid4().hex}"
    with SessionLocal.begin() as db:
        foreign_org = Organization(slug=f"foreign-{uuid4().hex}", name="Foreign Organization")
        foreign_user = User(
            oidc_subject=f"foreign-subject-{uuid4().hex}",
            email=f"foreign-{uuid4().hex}@example.test",
            display_name="Foreign Investor",
        )
        db.add_all([foreign_org, foreign_user])
        db.flush()
        db.add_all([
            Membership(organization_id=foreign_org.id, user_id=foreign_user.id, role="investor", active=True),
            DbSession(
                token_hash=token_hash(foreign_token),
                user_id=foreign_user.id,
                expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
            ),
        ])

    client.cookies.set("atlas_session", foreign_token)
    history_url = f"/api/v1/portfolios/{portfolio_id}/imports"
    assert client.get(history_url).status_code == 404
    assert client.get(f"{history_url}/{details['id']}").status_code == 404


def test_import_history_reopens_preview_completed_and_partial_batches_after_new_session(identity, auth_headers):
    from app.modules.imports.service import process_import_batch

    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Import history states")
    completed_preview = create_preview(client, portfolio_id, identity["csrf"]).json()
    assert confirm_preview(client, portfolio_id, completed_preview, auth_headers).status_code == 202
    assert process_import_batch(completed_preview["id"])["status"] == "completed"

    partial_content = (
        b"external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees\n"
        b"invalid,deposit,BRL,2026-12-04T12:00:00Z,,,,,0\n"
        b"valid,deposit,BRL,2026-12-05T12:00:00Z,10,,,,0\n"
    )
    partial_preview = create_preview(client, portfolio_id, identity["csrf"], partial_content).json()
    assert confirm_preview(client, portfolio_id, partial_preview, auth_headers).status_code == 202
    assert process_import_batch(partial_preview["id"])["status"] == "partial"

    preview_only = create_preview(client, portfolio_id, identity["csrf"]).json()
    renewed_token = f"renewed-session-{uuid4().hex}"
    with SessionLocal.begin() as db:
        db.add(DbSession(
            token_hash=token_hash(renewed_token),
            user_id=identity["user_id"],
            expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
        ))
    client.cookies.set("atlas_session", renewed_token)

    history = client.get(f"/api/v1/portfolios/{portfolio_id}/imports", params={"limit": 10})
    assert history.status_code == 200, history.text
    summaries = {item["id"]: item for item in history.json()["items"]}
    expected_statuses = {
        preview_only["id"]: "preview",
        partial_preview["id"]: "partial",
        completed_preview["id"]: "completed",
    }
    expected_outcomes = {
        preview_only["id"]: (0, 0, 3),
        partial_preview["id"]: (1, 1, 0),
        completed_preview["id"]: (3, 0, 0),
    }
    for batch_id, expected_status in expected_statuses.items():
        summary = summaries[batch_id]
        assert summary["status"] == expected_status
        assert (summary["accepted_count"], summary["rejected_count"], summary["pending_count"]) == expected_outcomes[batch_id]
        detail = client.get(f"/api/v1/portfolios/{portfolio_id}/imports/{batch_id}")
        assert detail.status_code == 200, detail.text
        assert detail.json()["status"] == expected_status
