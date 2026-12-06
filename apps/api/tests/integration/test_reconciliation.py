from conftest import create_portfolio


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
    assert history[0]["adjustment_entry_id"] == adjustment.json()["id"]
    assert history[1]["adjustment_entry_id"] is None
    assert client.get(f"/api/v1/portfolios/{portfolio_id}/positions").json()["portfolio_value"] == "217.00"
