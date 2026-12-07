from decimal import Decimal

from app.modules.portfolios.domain import money


def test_reference_trade_rounding():
    purchase_cost = money(Decimal("10") * Decimal("10") + Decimal("2"))
    average_cost = purchase_cost / Decimal("10")
    sale_cost = money(average_cost * Decimal("4"))
    proceeds = money(Decimal("4") * Decimal("12") - Decimal("1"))
    assert purchase_cost == Decimal("102.00")
    assert average_cost == Decimal("10.200000")
    assert sale_cost == Decimal("40.80")
    assert proceeds - sale_cost == Decimal("6.20")
