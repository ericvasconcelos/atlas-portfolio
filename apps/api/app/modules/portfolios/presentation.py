from decimal import Decimal

from app.modules.portfolios.domain import money
from app.models import Portfolio


def money_string(value: Decimal | None) -> str | None:
    return format(money(value), "f") if value is not None else None


def portfolio_json(portfolio: Portfolio) -> dict:
    return {
        "id": portfolio.id,
        "name": portfolio.name,
        "base_currency": portfolio.base_currency,
        "version": portfolio.version,
        "created_at": portfolio.created_at.isoformat() if portfolio.created_at else None,
    }
