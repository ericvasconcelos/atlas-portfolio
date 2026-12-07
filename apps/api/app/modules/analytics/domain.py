from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

from app.modules.market.domain import observation_is_fresh
from app.modules.portfolios.domain import money


@dataclass(frozen=True)
class PositionCalculation:
    market_value_native: Decimal | None
    fx_rate: Decimal | None
    market_value_base: Decimal | None
    issues: tuple[str, ...]


def calculate_position_value(
    *,
    quantity: Decimal,
    currency: str,
    base_currency: str,
    valuation_at: datetime,
    price: Decimal | None,
    price_reference_at: datetime | None,
    fx_rate: Decimal | None,
    fx_reference_at: datetime | None = None,
) -> PositionCalculation:
    """Calculate native/base values while preserving explicit incomplete states.

    FX rates use quote units per one base unit. To convert a USD position into
    BRL, use the USD/BRL rate (BRL per USD).
    """
    if quantity <= 0:
        raise ValueError("Position quantity must be positive")
    if price is not None and price <= 0:
        raise ValueError("Price must be positive")
    if fx_rate is not None and fx_rate <= 0:
        raise ValueError("FX rate must be positive")

    issues: list[str] = []
    if price is None or price_reference_at is None:
        return PositionCalculation(None, None, None, ("missing_price",))

    native_value = money(quantity * price)
    if not observation_is_fresh(price_reference_at, valuation_at):
        issues.append("stale_price")

    if currency == base_currency:
        used_fx_rate = None
        base_value = native_value
    elif fx_rate is None:
        used_fx_rate = None
        base_value = None
        issues.append("missing_fx")
    else:
        used_fx_rate = fx_rate
        base_value = money(native_value * fx_rate)
        if fx_reference_at is None:
            issues.append("missing_fx")
            base_value = None
        elif not observation_is_fresh(fx_reference_at, valuation_at):
            issues.append("stale_fx")
            base_value = None

    return PositionCalculation(
        market_value_native=native_value,
        fx_rate=used_fx_rate,
        market_value_base=base_value,
        issues=tuple(issues),
    )
