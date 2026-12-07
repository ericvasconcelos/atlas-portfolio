"""Pure Decimal calculations for frozen simulation inputs."""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext

from app.modules.portfolios.domain import money

PERCENT_QUANTUM = Decimal("0.00000001")

def _decimal_string(value: Decimal | None) -> str | None:
    if value is None:
        return None
    # Invalid, extreme caller inputs must remain compact in the immutable
    # manifest and rejection result instead of expanding millions of zeroes.
    parts = value.as_tuple()
    if abs(parts.exponent) > 1000 or (value and abs(value.adjusted()) > 1000):
        return str(value)
    return format(value, "f")

def _as_decimal(value: str | None, *, default: Decimal | None = None) -> Decimal | None:
    if value is None:
        return default
    try:
        parsed = Decimal(value)
    except (InvalidOperation, ValueError):
        return default
    return parsed if parsed.is_finite() else default

def _fits_numeric(value: Decimal, *, precision: int = 24, scale: int = 8) -> bool:
    """Return whether a finite Decimal fits NUMERIC(precision, scale)."""
    if not value.is_finite():
        return False
    parts = value.as_tuple()
    digits = list(parts.digits)
    exponent = parts.exponent
    while digits and digits[-1] == 0:
        digits.pop()
        exponent += 1
    if not digits:
        return True
    fractional_digits = max(-exponent, 0)
    integer_digits = max(len(digits) + exponent, 0)
    return fractional_digits <= scale and integer_digits <= precision - scale

def _integer_digits(value: Decimal) -> int:
    parts = value.as_tuple()
    digits = list(parts.digits)
    exponent = parts.exponent
    while digits and digits[-1] == 0:
        digits.pop()
        exponent += 1
    return max(len(digits) + exponent, 0) if digits else 0

def _fractional_digits(value: Decimal) -> int:
    parts = value.as_tuple()
    digits = list(parts.digits)
    exponent = parts.exponent
    while digits and digits[-1] == 0:
        digits.pop()
        exponent += 1
    return max(-exponent, 0) if digits else 0

def _weight_percent(value: Decimal, total: Decimal) -> str:
    if total <= 0:
        return "0.00000000"
    return format((value * Decimal("100") / total).quantize(PERCENT_QUANTUM, rounding=ROUND_HALF_UP), "f")

def calculate_simulation(input_manifest: dict) -> dict:
    """Calculate with enough Decimal precision for the supported NUMERIC ranges."""
    with localcontext() as context:
        context.prec = 80
        return _calculate_simulation(input_manifest)

def _calculate_simulation(input_manifest: dict) -> dict:
    """Return a deterministic hypothetical result without changing the ledger."""
    scenario = input_manifest["scenario"]
    kind = scenario["kind"]
    symbol = scenario["instrument"]
    quantity = _as_decimal(scenario.get("quantity"), default=Decimal("0")) or Decimal("0")
    fee_input = _as_decimal(scenario.get("fees"), default=Decimal("0")) or Decimal("0")
    fee_in_range = _fits_numeric(fee_input)
    fee = money(fee_input) if fee_input.is_finite() and fee_in_range else fee_input
    cash_before = _as_decimal(input_manifest.get("cash"), default=Decimal("0")) or Decimal("0")
    currency = input_manifest["base_currency"]
    positions = input_manifest["positions"]
    current = next((position for position in positions if position["instrument"] == symbol), None)
    current_quantity = _as_decimal(current.get("quantity"), default=Decimal("0")) if current else Decimal("0")
    current_quantity = current_quantity or Decimal("0")
    current_position_value = _as_decimal(current.get("market_value_base"), default=None) if current else Decimal("0")
    selected_price = scenario.get("price_observation")
    unit_price = _as_decimal(selected_price.get("value"), default=None) if selected_price else None

    before_values: dict[str, Decimal] = {}
    complete_positions = True
    for position in positions:
        value = _as_decimal(position.get("market_value_base"), default=None)
        issues = position.get("issues") or []
        if value is None or issues or not _fits_numeric(value):
            complete_positions = False
        else:
            before_values[position["instrument"]] = money(value)
    cash_in_range = _fits_numeric(cash_before)
    position_total_raw = sum(before_values.values(), Decimal("0"))
    position_total_in_range = _fits_numeric(position_total_raw)
    portfolio_value_raw = cash_before + position_total_raw
    portfolio_value_in_range = _fits_numeric(portfolio_value_raw)
    complete_positions = complete_positions and cash_in_range and position_total_in_range and portfolio_value_in_range
    position_total_before = money(position_total_raw) if position_total_in_range else Decimal("0.00")
    portfolio_value_before = money(portfolio_value_raw) if portfolio_value_in_range else Decimal("0.00")

    rule_code: str | None = None
    explanation = "The hypothetical trade passed the supported portfolio rules."
    if kind not in ("purchase", "sale"):
        rule_code, explanation = "unsupported_simulation_kind", "Choose a purchase or sale simulation."
    elif not scenario.get("instrument_active"):
        rule_code, explanation = "instrument_inactive", "Choose an active instrument."
    elif scenario.get("instrument_currency") != currency:
        rule_code, explanation = "instrument_currency_mismatch", "The instrument currency must match the portfolio currency."
    elif quantity <= 0:
        rule_code, explanation = "invalid_quantity", "Quantity must be greater than zero."
    elif fee_input < 0:
        rule_code, explanation = "invalid_fees", "Fees cannot be negative."
    elif not complete_positions or input_manifest.get("valuation_completeness") != "complete":
        rule_code, explanation = "incomplete_valuation", "The frozen valuation has missing or stale inputs. Refresh the valuation before simulating a trade."
    elif selected_price is None or unit_price is None:
        rule_code, explanation = "missing_price", "No eligible price was frozen for this instrument. Refresh the valuation or choose an instrument with a supported price."
    elif unit_price <= 0 or not _fits_numeric(unit_price, precision=24, scale=10):
        rule_code, explanation = "invalid_price", "The frozen price is outside the supported numeric range. Create a fresh valuation."
    elif "stale_price" in scenario.get("price_issues", []):
        rule_code, explanation = "stale_price", "The frozen instrument price is stale. Create a fresh valuation before simulating a trade."
    elif "invalid_price_currency" in scenario.get("price_issues", []):
        rule_code, explanation = "invalid_price_currency", "The frozen price currency does not match the instrument currency."
    elif selected_price.get("currency") != currency:
        rule_code, explanation = "instrument_currency_mismatch", "The price currency must match the portfolio currency."

    precision = scenario.get("quantity_precision")
    if rule_code is None and (not isinstance(precision, int) or precision < 0 or precision > 8):
        rule_code, explanation = "invalid_instrument_precision", "The instrument quantity precision is unsupported."
    if rule_code is None and _integer_digits(quantity) > 16:
        rule_code, explanation = "quantity_out_of_range", "Quantity exceeds the supported numeric range."
    if rule_code is None and _fractional_digits(quantity) > precision:
        rule_code, explanation = "invalid_quantity_precision", f"Quantity supports at most {precision} decimal places for this instrument."
    if rule_code is None and not fee_in_range:
        rule_code, explanation = "fees_out_of_range", "Fees exceed the supported numeric range."

    incomplete_rule_codes = {
        "incomplete_valuation",
        "missing_price",
        "stale_price",
        "invalid_price_currency",
        "invalid_price",
    }
    initial_outcome = "incomplete" if rule_code in incomplete_rule_codes else "rejected" if rule_code else "accepted"
    base_result = {
        "outcome": initial_outcome,
        "rule_code": rule_code,
        "explanation": explanation,
        "currency": currency,
        "instrument": symbol,
        "kind": kind,
        "quantity": _decimal_string(quantity),
        "unit_price": _decimal_string(unit_price),
        "fees": _decimal_string(fee),
        "gross_value": None,
        "cash_before": _decimal_string(money(cash_before)),
        "cash_after": None,
        "quantity_before": _decimal_string(current_quantity),
        "quantity_after": None,
        "position_value_before": _decimal_string(current_position_value),
        "position_value_after": None,
        "portfolio_value_before": _decimal_string(portfolio_value_before) if complete_positions else None,
        "portfolio_value_after": None,
        "concentration_before": {
            name: _weight_percent(value, portfolio_value_before)
            for name, value in sorted(before_values.items())
        } if complete_positions else {},
        "concentration_after": {},
    }
    if rule_code is not None or unit_price is None:
        return base_result

    gross_raw = quantity * unit_price
    gross = money(gross_raw)
    if not _fits_numeric(gross):
        base_result["rule_code"] = "gross_value_out_of_range"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "The hypothetical trade value exceeds the supported numeric range."
        return base_result
    if kind == "purchase" and cash_before < gross + fee:
        base_result["rule_code"] = "insufficient_cash"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "Available cash does not cover the purchase value and explicit fees."
        base_result["gross_value"] = _decimal_string(gross)
        return base_result
    if kind == "sale" and current_quantity < quantity:
        base_result["rule_code"] = "insufficient_quantity"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "The portfolio does not hold enough units for this sale."
        base_result["gross_value"] = _decimal_string(gross)
        return base_result

    cash_after = money(cash_before - gross - fee) if kind == "purchase" else money(cash_before + gross - fee)
    if cash_after < 0:
        base_result["rule_code"] = "sale_proceeds_below_fee"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "Sale proceeds do not cover the explicit fee without making cash negative."
        base_result["gross_value"] = _decimal_string(gross)
        return base_result

    quantity_after = current_quantity + quantity if kind == "purchase" else current_quantity - quantity
    if not _fits_numeric(quantity_after):
        base_result["rule_code"] = "quantity_out_of_range"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "The resulting position quantity exceeds the supported numeric range."
        base_result["gross_value"] = _decimal_string(gross)
        return base_result
    position_value_raw = quantity_after * unit_price
    position_value_after = money(position_value_raw)
    if not _fits_numeric(position_value_after):
        base_result["rule_code"] = "position_value_out_of_range"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "The resulting position value exceeds the supported numeric range."
        base_result["gross_value"] = _decimal_string(gross)
        return base_result
    after_values = dict(before_values)
    if quantity_after == 0:
        after_values.pop(symbol, None)
    else:
        after_values[symbol] = position_value_after
    position_total_after_raw = sum(after_values.values(), Decimal("0"))
    portfolio_value_after_raw = cash_after + position_total_after_raw
    if not _fits_numeric(position_total_after_raw) or not _fits_numeric(portfolio_value_after_raw):
        base_result["rule_code"] = "portfolio_value_out_of_range"
        base_result["outcome"] = "rejected"
        base_result["explanation"] = "The resulting portfolio value exceeds the supported numeric range."
        base_result["gross_value"] = _decimal_string(gross)
        return base_result
    position_total_after = money(position_total_after_raw)
    portfolio_value_after = money(portfolio_value_after_raw)
    base_result.update({
        "outcome": "accepted",
        "gross_value": _decimal_string(gross),
        "cash_after": _decimal_string(cash_after),
        "quantity_after": _decimal_string(quantity_after),
        "position_value_after": _decimal_string(position_value_after),
        "portfolio_value_after": _decimal_string(portfolio_value_after),
        "concentration_after": {
            name: _weight_percent(value, portfolio_value_after)
            for name, value in sorted(after_values.items())
        },
    })
    return base_result
