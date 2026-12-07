from conftest import create_portfolio


def test_activity_lists_every_entry_in_effective_date_order(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers, "Chronological activity")

    earlier_entry = client.post(
        f"/api/v1/portfolios/{portfolio_id}/entries",
        headers={**auth_headers, "Idempotency-Key": "earlier-entry"},
        json={
            "kind": "deposit",
            "currency": "BRL",
            "amount": "10.00",
            "effective_at": "2026-12-01T12:00:00Z",
        },
    )
    later_entry = client.post(
        f"/api/v1/portfolios/{portfolio_id}/entries",
        headers={**auth_headers, "Idempotency-Key": "later-entry"},
        json={
            "kind": "deposit",
            "currency": "BRL",
            "amount": "20.00",
            "effective_at": "2026-12-02T12:00:00Z",
        },
    )
    assert earlier_entry.status_code == 201, earlier_entry.text
    assert later_entry.status_code == 201, later_entry.text

    response = client.get(f"/api/v1/portfolios/{portfolio_id}/entries")

    assert response.status_code == 200
    items = response.json()["items"]
    assert [item["id"] for item in items] == [earlier_entry.json()["id"], later_entry.json()["id"]]
