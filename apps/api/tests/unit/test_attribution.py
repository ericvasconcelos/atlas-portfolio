from decimal import Decimal

import pytest

from app.modules.analytics.attribution import calculate_attribution


def test_synthetic_foreign_stock_attribution_is_additive_in_base_currency():
    result = calculate_attribution(
        quantity=Decimal("4"),
        start_price=Decimal("10"),
        end_price=Decimal("12.5"),
        start_fx_rate=Decimal("5"),
        end_fx_rate=Decimal("5.44"),
        fees=Decimal("2"),
        external_flows=(Decimal("100"),),
        income=Decimal("0"),
        base_currency="BRL",
        sources={
            "price": ("synthetic-usd-stock-v1",),
            "fx": ("synthetic-usd-brl-v1",),
            "fees": ("synthetic-fee-v1",),
            "income": ("synthetic-no-income-v1",),
        },
    )

    assert result.completeness == "complete"
    assert result.price_effect == Decimal("50.00")
    assert result.fx_effect == Decimal("22.00")
    assert result.fee_effect == Decimal("-2.00")
    assert result.income_effect == Decimal("0.00")
    assert result.investment_gain == Decimal("70.00")
    assert result.external_flow_total == Decimal("100.00")
    assert result.opening_position_value == Decimal("200.00")
    assert result.closing_position_value == Decimal("272.00")
    assert result.portfolio_value_change == Decimal("170.00")
    assert result.sources["price"] == ("synthetic-usd-stock-v1",)
    assert "interaction assigned to FX" in result.method


@pytest.mark.parametrize(
    ("start_fx_rate", "end_fx_rate", "expected_gap"),
    [
        (None, Decimal("5.44"), "missing_start_fx"),
        (Decimal("5"), None, "missing_end_fx"),
    ],
)
def test_missing_fx_withholds_definitive_attribution_totals(
    start_fx_rate, end_fx_rate, expected_gap
):
    result = calculate_attribution(
        quantity=Decimal("4"),
        start_price=Decimal("10"),
        end_price=Decimal("12.5"),
        start_fx_rate=start_fx_rate,
        end_fx_rate=end_fx_rate,
        fees=Decimal("2"),
        income=Decimal("0"),
        base_currency="BRL",
    )

    assert result.completeness == "incomplete"
    assert result.price_effect is None
    assert result.fx_effect is None
    assert result.opening_position_value is None
    assert result.closing_position_value is None
    assert result.investment_gain is None
    assert result.portfolio_value_change is None
    assert expected_gap in result.gaps


def test_unknown_income_is_a_gap_and_suppresses_net_gain():
    result = calculate_attribution(
        quantity=Decimal("4"),
        start_price=Decimal("10"),
        end_price=Decimal("12.5"),
        start_fx_rate=Decimal("5"),
        end_fx_rate=Decimal("5.44"),
        fees=Decimal("2"),
        income=None,
        base_currency="BRL",
    )

    assert result.price_effect == Decimal("50.00")
    assert result.fx_effect == Decimal("22.00")
    assert result.investment_gain is None
    assert result.completeness == "incomplete"
    assert "income_not_supported" in result.gaps


def test_rounding_residual_is_assigned_to_fx_and_bridge_reconciles():
    result = calculate_attribution(
        quantity=Decimal("1"),
        start_price=Decimal("1"),
        end_price=Decimal("1.004"),
        start_fx_rate=Decimal("1"),
        end_fx_rate=Decimal("1.004"),
        fees=Decimal("0"),
        external_flows=(Decimal("100"),),
        income=Decimal("0"),
        base_currency="BRL",
    )

    displayed_gain = (
        result.price_effect
        + result.fx_effect
        + result.fee_effect
        + result.income_effect
    )
    assert result.price_effect == Decimal("0.00")
    assert result.fx_effect == Decimal("0.01")
    assert displayed_gain == result.investment_gain == Decimal("0.01")
    assert result.portfolio_value_change == Decimal("100.01")
    assert result.portfolio_value_change == displayed_gain + result.external_flow_total


def test_decimal_inputs_and_explicit_nonnegative_fees_are_required():
    with pytest.raises(TypeError, match="Decimal"):
        calculate_attribution(
            quantity=4.0,  # type: ignore[arg-type]
            start_price=Decimal("10"),
            end_price=Decimal("12.5"),
            start_fx_rate=Decimal("5"),
            end_fx_rate=Decimal("5.44"),
            fees=Decimal("2"),
            income=Decimal("0"),
            base_currency="BRL",
        )

    with pytest.raises(ValueError, match="fees"):
        calculate_attribution(
            quantity=Decimal("4"),
            start_price=Decimal("10"),
            end_price=Decimal("12.5"),
            start_fx_rate=Decimal("5"),
            end_fx_rate=Decimal("5.44"),
            fees=Decimal("-0.01"),
            income=Decimal("0"),
            base_currency="BRL",
        )
