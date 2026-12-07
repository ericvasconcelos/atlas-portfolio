from decimal import Decimal

from app.modules.simulations.domain import calculate_simulation


def simulation_manifest(**overrides):
    manifest = {
        "schema_version": "simulation-manifest-v1",
        "calculation_version": "simulation-v1",
        "base_currency": "BRL",
        "cash": "120.00",
        "portfolio_value": "140.00",
        "valuation_completeness": "complete",
        "valuation_coverage": {"ATLS": []},
        "positions": [{
            "instrument": "ATLS",
            "quantity": "2.00000000",
            "currency": "BRL",
            "cost_basis": "16.00",
            "price": "10.0000000000",
            "market_value_base": "20.00",
            "issues": [],
            "quantity_precision": 8,
            "active": True,
        }],
        "scenario": {
            "kind": "purchase",
            "instrument": "ATLS",
            "quantity": "1",
            "fees": "2",
            "quantity_precision": 8,
            "instrument_currency": "BRL",
            "instrument_active": True,
            "price_observation": {"id": "price-v1", "value": "10.0000000000", "currency": "BRL", "version": 1},
            "price_issues": [],
        },
    }
    manifest.update(overrides)
    return manifest


def test_purchase_simulation_returns_cash_quantity_and_concentration_without_mutation():
    result = calculate_simulation(simulation_manifest())

    assert result["outcome"] == "accepted"
    assert result["rule_code"] is None
    assert result["gross_value"] == "10.00"
    assert result["fees"] == "2.00"
    assert result["cash_before"] == "120.00"
    assert result["cash_after"] == "108.00"
    assert result["quantity_before"] == "2.00000000"
    assert result["quantity_after"] == "3.00000000"
    assert result["position_value_before"] == "20.00"
    assert result["position_value_after"] == "30.00"
    assert result["portfolio_value_before"] == "140.00"
    assert result["portfolio_value_after"] == "138.00"
    assert result["concentration_before"] == {"ATLS": "14.28571429"}
    assert result["concentration_after"] == {"ATLS": "21.73913043"}


def test_sale_simulation_reduces_quantity_and_adds_net_proceeds_to_cash():
    manifest = simulation_manifest()
    manifest["scenario"].update({"kind": "sale", "quantity": "1", "fees": "1"})

    result = calculate_simulation(manifest)

    assert result["outcome"] == "accepted"
    assert result["gross_value"] == "10.00"
    assert result["cash_after"] == "129.00"
    assert result["quantity_after"] == "1.00000000"
    assert result["position_value_after"] == "10.00"
    assert result["portfolio_value_after"] == "139.00"


def test_simulation_rejections_identify_cash_quantity_precision_and_incomplete_rules():
    low_cash = simulation_manifest()
    low_cash["cash"] = "1.00"
    assert calculate_simulation(low_cash)["rule_code"] == "insufficient_cash"

    insufficient_sale = simulation_manifest()
    insufficient_sale["scenario"].update({"kind": "sale", "quantity": "3"})
    assert calculate_simulation(insufficient_sale)["rule_code"] == "insufficient_quantity"

    invalid_precision = simulation_manifest()
    invalid_precision["scenario"]["quantity"] = "1.000000001"
    invalid_precision["scenario"]["quantity_precision"] = 8
    assert calculate_simulation(invalid_precision)["rule_code"] == "invalid_quantity_precision"

    incomplete = simulation_manifest(valuation_completeness="incomplete")
    incomplete_result = calculate_simulation(incomplete)
    assert incomplete_result["rule_code"] == "incomplete_valuation"
    assert incomplete_result["outcome"] == "incomplete"


def test_ineligible_or_stale_price_is_rejected_with_a_rule_code():
    stale = simulation_manifest()
    stale["scenario"]["price_issues"] = ["stale_price"]
    stale_result = calculate_simulation(stale)
    assert stale_result["rule_code"] == "stale_price"
    assert stale_result["outcome"] == "incomplete"

    missing = simulation_manifest()
    missing["scenario"]["price_observation"] = None
    missing["scenario"]["price_issues"] = ["missing_price"]
    missing_result = calculate_simulation(missing)
    assert missing_result["rule_code"] == "missing_price"
    assert missing_result["outcome"] == "incomplete"


def test_extreme_finite_inputs_are_explicitly_rejected_without_decimal_overflow():
    huge_quantity = simulation_manifest()
    huge_quantity["scenario"]["quantity"] = "1E+999999999999999999"
    quantity_result = calculate_simulation(huge_quantity)
    assert quantity_result["outcome"] == "rejected"
    assert quantity_result["rule_code"] == "quantity_out_of_range"
    assert quantity_result["quantity"] == "1E+999999999999999999"

    huge_fees = simulation_manifest()
    huge_fees["scenario"]["fees"] = "1E+999999999999999999"
    fee_result = calculate_simulation(huge_fees)
    assert fee_result["outcome"] == "rejected"
    assert fee_result["rule_code"] == "fees_out_of_range"
    assert fee_result["fees"] == "1E+999999999999999999"


def test_incomplete_position_keeps_known_cash_and_does_not_report_missing_value_as_zero():
    manifest = simulation_manifest(valuation_completeness="incomplete")
    manifest["positions"][0]["market_value_base"] = None
    manifest["positions"][0]["issues"] = ["missing_fx"]

    result = calculate_simulation(manifest)

    assert result["outcome"] == "incomplete"
    assert result["cash_before"] == "120.00"
    assert result["position_value_before"] is None
    assert result["portfolio_value_before"] is None
