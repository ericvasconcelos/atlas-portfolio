"""Decimal-only return attribution for constant-quantity periods."""

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from typing import Mapping, Sequence


MONEY_QUANTUM = Decimal("0.01")
ATTRIBUTION_METHOD = (
    "constant-quantity-v1: price = quantity * (end price - start price) * start FX; "
    "FX = quantity * end price * (end FX - start FX), with interaction assigned to FX; "
    "fees are deducted; external cash flows are excluded from investment gain."
)


@dataclass(frozen=True)
class AttributionResult:
    """An additive explanation of portfolio-currency gain and known data gaps."""

    base_currency: str
    completeness: str
    price_effect: Decimal | None
    fx_effect: Decimal | None
    fee_effect: Decimal
    income_effect: Decimal | None
    investment_gain: Decimal | None
    opening_position_value: Decimal | None
    closing_position_value: Decimal | None
    external_flow_total: Decimal
    portfolio_value_change: Decimal | None
    gaps: tuple[str, ...]
    sources: Mapping[str, tuple[str, ...]]
    method: str = ATTRIBUTION_METHOD

    def to_jsonable(self) -> dict:
        """Return a JSON-safe representation while preserving Decimal scales."""
        return {
            "base_currency": self.base_currency,
            "completeness": self.completeness,
            "price_effect": _decimal_string(self.price_effect),
            "fx_effect": _decimal_string(self.fx_effect),
            "fee_effect": _decimal_string(self.fee_effect),
            "income_effect": _decimal_string(self.income_effect),
            "investment_gain": _decimal_string(self.investment_gain),
            "opening_position_value": _decimal_string(self.opening_position_value),
            "closing_position_value": _decimal_string(self.closing_position_value),
            "external_flow_total": _decimal_string(self.external_flow_total),
            "portfolio_value_change": _decimal_string(self.portfolio_value_change),
            "gaps": list(self.gaps),
            "sources": {name: list(values) for name, values in self.sources.items()},
            "method": self.method,
        }


def _require_decimal(value: Decimal, field: str) -> Decimal:
    if not isinstance(value, Decimal):
        raise TypeError(f"{field} must be a Decimal")
    if not value.is_finite():
        raise ValueError(f"{field} must be finite")
    return value


def _decimal_string(value: Decimal | None) -> str | None:
    return format(value, "f") if value is not None else None


def _money(value: Decimal) -> Decimal:
    return value.quantize(MONEY_QUANTUM, rounding=ROUND_HALF_UP)


def calculate_attribution(
    *,
    quantity: Decimal,
    start_price: Decimal,
    end_price: Decimal,
    start_fx_rate: Decimal | None,
    end_fx_rate: Decimal | None,
    fees: Decimal,
    base_currency: str,
    external_flows: Sequence[Decimal] = (),
    income: Decimal | None,
    sources: Mapping[str, Sequence[str]] | None = None,
) -> AttributionResult:
    """Calculate price, FX, fee, and income effects in portfolio currency.

    FX is quote-currency units per one base-currency unit: for example,
    ``5`` for USD/BRL means BRL 5 per USD. The constant-quantity method assigns
    the price/FX interaction to the FX component. External deposits and
    withdrawals affect portfolio value change but are excluded from investment
    gain. ``income=None`` means no income feed supports the period and leaves
    the result incomplete; an explicit zero is different and means the source
    confirmed no income for this synthetic period.
    """
    quantity = _require_decimal(quantity, "quantity")
    start_price = _require_decimal(start_price, "start_price")
    end_price = _require_decimal(end_price, "end_price")
    fees = _require_decimal(fees, "fees")
    if start_fx_rate is not None:
        start_fx_rate = _require_decimal(start_fx_rate, "start_fx_rate")
    if end_fx_rate is not None:
        end_fx_rate = _require_decimal(end_fx_rate, "end_fx_rate")
    if income is not None:
        income = _require_decimal(income, "income")

    flow_values = tuple(_require_decimal(flow, "external_flows") for flow in external_flows)
    if quantity <= 0:
        raise ValueError("quantity must be positive")
    if start_price <= 0 or end_price <= 0:
        raise ValueError("prices must be positive")
    if start_fx_rate is not None and start_fx_rate <= 0:
        raise ValueError("start_fx_rate must be positive")
    if end_fx_rate is not None and end_fx_rate <= 0:
        raise ValueError("end_fx_rate must be positive")
    if fees < 0:
        raise ValueError("fees cannot be negative")
    if len(base_currency) != 3 or not base_currency.isalpha() or base_currency != base_currency.upper():
        raise ValueError("base_currency must be an uppercase three-letter code")

    normalized_sources = {
        name: tuple(values)
        for name, values in (sources or {}).items()
    }
    flow_total = _money(sum(flow_values, Decimal("0")))
    fee_effect = -_money(fees)
    income_effect = _money(income) if income is not None else None
    gaps: list[str] = []
    if start_fx_rate is None:
        gaps.append("missing_start_fx")
    if end_fx_rate is None:
        gaps.append("missing_end_fx")
    if income is None:
        gaps.append("income_not_supported")

    if start_fx_rate is None or end_fx_rate is None:
        return AttributionResult(
            base_currency=base_currency,
            completeness="incomplete",
            price_effect=None,
            fx_effect=None,
            fee_effect=fee_effect,
            income_effect=income_effect,
            investment_gain=None,
            opening_position_value=None,
            closing_position_value=None,
            external_flow_total=flow_total,
            portfolio_value_change=None,
            gaps=tuple(gaps),
            sources=normalized_sources,
        )

    opening_value = _money(quantity * start_price * start_fx_rate)
    closing_value = _money(quantity * end_price * end_fx_rate)
    price_effect = _money(quantity * (end_price - start_price) * start_fx_rate)
    fx_effect = _money(quantity * end_price * (end_fx_rate - start_fx_rate))

    if income_effect is None:
        investment_gain = None
        value_change = None
    else:
        # Use the displayed opening/closing values as the total-value bridge.
        # Separately rounded price and FX effects can differ from that bridge
        # by a cent, so assign the residual to FX to keep every displayed
        # component additive to the reported gain.
        investment_gain = _money(
            closing_value - opening_value + fee_effect + income_effect
        )
        component_total = price_effect + fx_effect + fee_effect + income_effect
        fx_effect += investment_gain - component_total
        value_change = _money(investment_gain + flow_total)

    return AttributionResult(
        base_currency=base_currency,
        completeness="complete" if not gaps else "incomplete",
        price_effect=price_effect,
        fx_effect=fx_effect,
        fee_effect=fee_effect,
        income_effect=income_effect,
        investment_gain=investment_gain,
        opening_position_value=opening_value,
        closing_position_value=closing_value,
        external_flow_total=flow_total,
        portfolio_value_change=value_change,
        gaps=tuple(gaps),
        sources=normalized_sources,
    )
