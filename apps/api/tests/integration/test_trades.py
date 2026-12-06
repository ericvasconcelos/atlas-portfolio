from decimal import Decimal

from conftest import create_portfolio


def post_entry(client, portfolio_id, headers, key, payload):
    return client.post(f"/api/v1/portfolios/{portfolio_id}/entries", headers={**headers, "Idempotency-Key": key}, json=payload)


def test_buy_and_sale_match_financial_oracle(identity, auth_headers):
    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers)
    assert post_entry(client, portfolio_id, auth_headers, "deposit", {"kind": "deposit", "currency": "BRL", "amount": "200"}).status_code == 201
    buy = post_entry(client, portfolio_id, auth_headers, "buy", {"kind": "purchase", "currency": "BRL", "instrument": "ATLS", "quantity": "10", "unit_price": "10", "fees": "2"})
    assert buy.status_code == 201, buy.text
    assert buy.json()["cash_balance"] == "98.00"
    sale = post_entry(client, portfolio_id, auth_headers, "sale", {"kind": "sale", "currency": "BRL", "instrument": "ATLS", "quantity": "4", "unit_price": "12", "fees": "1"})
    assert sale.status_code == 201, sale.text
    assert sale.json()["cash_balance"] == "145.00"
    assert sale.json()["realized_pnl"] == "6.20"

    result = client.get(f"/api/v1/portfolios/{portfolio_id}/positions")
    data = result.json()
    assert result.status_code == 200
    assert data["cash"] == "145.00"
    assert data["position_value"] == "72.00"
    assert data["portfolio_value"] == "217.00"
    assert data["positions"][0]["quantity"] == "6.00000000"
    assert data["positions"][0]["average_cost"] == "10.20000000"
    assert data["realized_pnl"] == "6.20"
    assert Decimal(data["positions"][0]["unrealized_pnl"]) == Decimal("10.80")


def test_concurrent_trades_cannot_spend_the_same_cash(identity, auth_headers):
    from concurrent.futures import ThreadPoolExecutor
    from fastapi.testclient import TestClient

    client = identity["client"]
    portfolio_id = create_portfolio(client, auth_headers)
    assert post_entry(client, portfolio_id, auth_headers, "deposit-concurrent", {"kind": "deposit", "currency": "BRL", "amount": "100"}).status_code == 201
    payloads = [
        {"kind": "purchase", "currency": "BRL", "instrument": "ATLS", "quantity": "8", "unit_price": "10", "fees": "0"},
        {"kind": "purchase", "currency": "BRL", "instrument": "RIVR", "quantity": "8", "unit_price": "10", "fees": "0"},
    ]

    def purchase(index):
        with TestClient(client.app) as concurrent_client:
            concurrent_client.cookies.update(client.cookies)
            return concurrent_client.post(
                f"/api/v1/portfolios/{portfolio_id}/entries",
                headers={**auth_headers, "Idempotency-Key": f"concurrent-{index}"},
                json=payloads[index],
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(purchase, range(2)))
    assert sorted(response.status_code for response in responses) == [201, 409]
    assert client.get(f"/api/v1/portfolios/{portfolio_id}/positions").json()["cash"] == "20.00"
