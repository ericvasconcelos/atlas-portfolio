from datetime import datetime, timezone
from decimal import Decimal

import pytest

from app.modules.analytics.domain import calculate_position_value
from app.modules.market.domain import business_day_age, observation_is_fresh


def test_weekend_is_excluded_from_synthetic_business_day_age():
    reference_at = datetime(2026, 12, 4, 21, tzinfo=timezone.utc)
    valuation_at = datetime(2026, 12, 7, 21, tzinfo=timezone.utc)

    assert business_day_age(reference_at, valuation_at) == 1
    assert observation_is_fresh(reference_at, valuation_at)


def test_price_is_stale_after_two_elapsed_synthetic_business_days():
    reference_at = datetime(2026, 12, 1, 21, tzinfo=timezone.utc)
    valuation_at = datetime(2026, 12, 4, 21, tzinfo=timezone.utc)

    assert business_day_age(reference_at, valuation_at) == 3
    assert not observation_is_fresh(reference_at, valuation_at)


def test_usd_position_converts_using_quote_currency_per_base_unit():
    result = calculate_position_value(
        quantity=Decimal("2"),
        currency="USD",
        base_currency="BRL",
        valuation_at=datetime(2026, 12, 4, 22, tzinfo=timezone.utc),
        price=Decimal("10.00"),
        price_reference_at=datetime(2026, 12, 4, 21, tzinfo=timezone.utc),
        fx_rate=Decimal("5.2000000000"),
        fx_reference_at=datetime(2026, 12, 4, 21, tzinfo=timezone.utc),
    )

    assert result.market_value_native == Decimal("20.00")
    assert result.market_value_base == Decimal("104.00")
    assert result.issues == ()


def test_missing_fx_preserves_native_value_and_withholds_base_value():
    result = calculate_position_value(
        quantity=Decimal("2"),
        currency="USD",
        base_currency="BRL",
        valuation_at=datetime(2026, 12, 4, 22, tzinfo=timezone.utc),
        price=Decimal("10.00"),
        price_reference_at=datetime(2026, 12, 4, 21, tzinfo=timezone.utc),
        fx_rate=None,
    )

    assert result.market_value_native == Decimal("20.00")
    assert result.market_value_base is None
    assert result.issues == ("missing_fx",)


def test_stale_fx_is_an_explicit_issue():
    result = calculate_position_value(
        quantity=Decimal("2"),
        currency="USD",
        base_currency="BRL",
        valuation_at=datetime(2026, 12, 4, 22, tzinfo=timezone.utc),
        price=Decimal("10.00"),
        price_reference_at=datetime(2026, 12, 4, 21, tzinfo=timezone.utc),
        fx_rate=Decimal("5.2000000000"),
        fx_reference_at=datetime(2026, 12, 1, 21, tzinfo=timezone.utc),
    )

    assert result.market_value_native == Decimal("20.00")
    assert result.market_value_base is None
    assert result.issues == ("stale_fx",)


@pytest.mark.parametrize(
    ("quantity", "price", "fx_rate", "message"),
    [
        (Decimal("0"), Decimal("10"), None, "quantity"),
        (Decimal("1"), Decimal("0"), None, "Price"),
        (Decimal("1"), Decimal("10"), Decimal("-1"), "FX rate"),
    ],
)
def test_position_calculation_rejects_nonpositive_inputs(quantity, price, fx_rate, message):
    with pytest.raises(ValueError, match=message):
        calculate_position_value(
            quantity=quantity,
            currency="BRL",
            base_currency="BRL",
            valuation_at=datetime(2026, 12, 4, 22, tzinfo=timezone.utc),
            price=price,
            price_reference_at=datetime(2026, 12, 4, 21, tzinfo=timezone.utc),
            fx_rate=fx_rate,
        )


@pytest.mark.parametrize(
    ("price", "reference_at", "expected_issues"),
    [
        (None, None, ("missing_price",)),
        (
            Decimal("10"),
            datetime(2026, 12, 1, 21, tzinfo=timezone.utc),
            ("stale_price",),
        ),
    ],
)
def test_incomplete_price_states_are_explicit(price, reference_at, expected_issues):
    result = calculate_position_value(
        quantity=Decimal("2"),
        currency="BRL",
        base_currency="BRL",
        valuation_at=datetime(2026, 12, 4, 22, tzinfo=timezone.utc),
        price=price,
        price_reference_at=reference_at,
        fx_rate=None,
    )

    assert result.issues == expected_issues
    if price is None:
        assert result.market_value_native is None
        assert result.market_value_base is None
    else:
        assert result.market_value_native == Decimal("20.00")
        assert result.market_value_base == Decimal("20.00")


def test_naive_timestamps_are_rejected():
    with pytest.raises(ValueError, match="timezone"):
        business_day_age(datetime(2026, 12, 1, 21), datetime(2026, 12, 2, 21))
