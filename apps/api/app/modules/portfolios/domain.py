from collections.abc import Iterable
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Protocol, TypedDict

from app.errors import Conflict, InvalidInput


MONEY_QUANTUM = Decimal("0.01")


class PositionEntry(Protocol):
    @property
    def kind(self) -> str: ...

    @property
    def instrument(self) -> str | None: ...

    @property
    def quantity(self) -> Decimal | None: ...

    @property
    def cost_basis(self) -> Decimal: ...

    @property
    def realized_pnl(self) -> Decimal: ...


class PositionTotals(TypedDict):
    quantity: Decimal
    cost: Decimal
    realized: Decimal


def decimal_value(value: str | None, field: str, *, optional: bool = False) -> Decimal | None:
    if value is None and optional:
        return None
    try:
        parsed = Decimal(value or "")
    except (InvalidOperation, ValueError):
        raise InvalidInput(f"{field} must be a decimal string")
    if not parsed.is_finite():
        raise InvalidInput(f"{field} must be finite")
    return parsed


def money(value: Decimal) -> Decimal:
    return value.quantize(MONEY_QUANTUM, rounding=ROUND_HALF_UP)


def position_state(entries: Iterable[PositionEntry]) -> dict[str, PositionTotals]:
    state: dict[str, PositionTotals] = {}
    for entry in entries:
        if not entry.instrument or entry.kind not in ("purchase", "sale"):
            continue
        position = state.setdefault(entry.instrument, {"quantity": Decimal("0"), "cost": Decimal("0"), "realized": Decimal("0")})
        if entry.kind == "purchase":
            position["quantity"] += entry.quantity or Decimal("0")
            position["cost"] += entry.cost_basis
        else:
            position["quantity"] -= entry.quantity or Decimal("0")
            position["cost"] -= entry.cost_basis
            position["realized"] += entry.realized_pnl
    return {symbol: value for symbol, value in state.items() if value["quantity"] != 0}


def trade_amounts(
    kind: str,
    *,
    quantity: Decimal,
    gross: Decimal,
    fees: Decimal,
    current: PositionTotals,
) -> tuple[Decimal, Decimal, Decimal]:
    if kind == "purchase":
        cost_basis = gross + fees
        return -cost_basis, cost_basis, Decimal("0")
    if current["quantity"] < quantity:
        raise Conflict("Sale quantity exceeds the available position")
    average_cost = current["cost"] / current["quantity"]
    cost_basis = money(average_cost * quantity)
    cash_delta = gross - fees
    return cash_delta, cost_basis, cash_delta - cost_basis
