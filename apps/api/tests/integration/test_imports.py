from conftest import create_portfolio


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


def test_preview_becomes_stale_when_portfolio_changes(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers)
    preview = create_preview(client, portfolio_id, identity["csrf"])
    assert preview.status_code == 201, preview.text
    details = preview.json()
    assert details["status"] == "preview"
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
    from app.imports import process_import_batch
    from app.models import ImportBatch
    from app.database import SessionLocal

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
    assert [row["status"] for row in middle["rows"]] == ["accepted", "accepted", "pending"]

    resumed = process_import_batch(details["id"])
    assert resumed == {"status": "completed", "processed": 1, "accepted": 3, "rejected": 0, "pending": 0}
    repeated = process_import_batch(details["id"])
    assert repeated["processed"] == 0
    assert client.get(f"/api/v1/portfolios/{portfolio_id}/positions").json()["cash"] == "200.00"
    with SessionLocal() as db:
        batch = db.get(ImportBatch, details["id"])
        assert batch.status == "completed"
