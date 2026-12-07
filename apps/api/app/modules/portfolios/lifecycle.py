from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from app.errors import NotFound
from app.models import AuditEvent, Portfolio, PortfolioGrant
from app.modules.identity import ActorContext


def accessible_portfolios(actor: ActorContext) -> Select[tuple[Portfolio]]:
    return select(Portfolio).where(
        Portfolio.organization_id == actor.organization_id,
        (Portfolio.owner_user_id == actor.user_id)
        | select(PortfolioGrant.id)
        .where(PortfolioGrant.portfolio_id == Portfolio.id, PortfolioGrant.user_id == actor.user_id)
        .exists(),
    )


def require_portfolio(db: Session, portfolio_id: str, actor: ActorContext, *, lock: bool = False) -> Portfolio:
    query = accessible_portfolios(actor).where(Portfolio.id == portfolio_id)
    if lock:
        query = query.with_for_update()
    portfolio = db.scalar(query)
    if portfolio is None:
        raise NotFound("Portfolio not found")
    return portfolio


def list_accessible_portfolios(db: Session, actor: ActorContext) -> list[Portfolio]:
    query = accessible_portfolios(actor).order_by(Portfolio.created_at, Portfolio.id)
    return list(db.scalars(query))


def create_portfolio_record(db: Session, actor: ActorContext, *, name: str, base_currency: str) -> Portfolio:
    with db.begin():
        portfolio = Portfolio(
            organization_id=actor.organization_id,
            owner_user_id=actor.user_id,
            name=name.strip(),
            base_currency=base_currency,
            version=1,
        )
        db.add(portfolio)
        db.flush()
        db.add(PortfolioGrant(portfolio_id=portfolio.id, user_id=actor.user_id, permission="owner"))
        db.add(AuditEvent(organization_id=actor.organization_id, actor_id=actor.user_id, portfolio_id=portfolio.id, action="portfolio.created", resource_id=portfolio.id, details={"currency": portfolio.base_currency}))
    return portfolio
