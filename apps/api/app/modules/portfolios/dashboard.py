import os
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy.orm import Session

from app.modules.portfolios.domain import money, position_state
from app.modules.market.domain import observation_is_fresh
from app.modules.market.observations import latest_prices
from app.modules.portfolios.ledger import ledger_entries, portfolio_cash
from app.models import Portfolio
from app.modules.portfolios.presentation import money_string
from app.formatting import decimal_string


def positions_json(db: Session, portfolio: Portfolio) -> dict:
    entries = ledger_entries(db, portfolio.id)
    state = position_state(entries)
    prices = latest_prices(db, list(state))
    valuation_at = dashboard_valuation_time()
    positions = []
    complete = True
    market_total = Decimal("0")
    realized = sum((value["realized"] for value in state.values()), Decimal("0"))
    for symbol in sorted(state):
        values = state[symbol]
        price = prices.get(symbol)
        quantity = values["quantity"]
        cost = money(values["cost"])
        if price is None:
            complete = False
            market_value = None
            unrealized = None
            price_info = None
        else:
            market_value = money(quantity * price.price)
            unrealized = money(market_value - cost)
            market_total += market_value
            fresh = price.reference_date <= valuation_at and observation_is_fresh(price.reference_date, valuation_at)
            if not fresh:
                complete = False
            price_info = {
                "value": decimal_string(price.price),
                "currency": price.currency,
                "source": price.source,
                "reference_date": price.reference_date.isoformat(),
                "version": price.version,
                "quality": price.quality,
                "freshness": "fresh" if fresh else "stale",
            }
        positions.append({
            "instrument": symbol,
            "quantity": decimal_string(quantity),
            "cost_basis": money_string(cost),
            "average_cost": decimal_string((values["cost"] / quantity).quantize(Decimal("0.00000001"), rounding=ROUND_HALF_UP)) if quantity else "0",
            "realized_pnl": money_string(values["realized"]),
            "price": price_info,
            "market_value": money_string(market_value),
            "unrealized_pnl": money_string(unrealized),
        })
    cash = money(portfolio_cash(db, portfolio.id))
    total = money(cash + market_total) if complete else None
    return {
        "portfolio_id": portfolio.id,
        "currency": portfolio.base_currency,
        "portfolio_version": portfolio.version,
        "cash": money_string(cash),
        "position_value": money_string(market_total) if complete else None,
        "portfolio_value": money_string(total),
        "realized_pnl": money_string(realized),
        "completeness": "complete" if complete else "incomplete",
        "positions": positions,
    }


def dashboard_valuation_time() -> datetime:
    """Use current UTC time, with an optional fixed clock for reproducible demo checks."""
    configured = os.getenv("ATLAS_DASHBOARD_AS_OF")
    if not configured:
        return datetime.now(timezone.utc)
    try:
        value = datetime.fromisoformat(configured.replace("Z", "+00:00"))
    except ValueError as error:
        raise RuntimeError("ATLAS_DASHBOARD_AS_OF must be an ISO 8601 timestamp") from error
    if value.tzinfo is None or value.utcoffset() is None:
        raise RuntimeError("ATLAS_DASHBOARD_AS_OF must include a timezone")
    return value.astimezone(timezone.utc)
