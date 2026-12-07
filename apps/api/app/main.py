from fastapi import FastAPI
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.database import engine
from app.http.errors import register_application_errors
from app.modules.analytics.router import router as analytics_router
from app.modules.identity.router import router as identity_router
from app.modules.imports.router import router as imports_router
from app.modules.market.router import router as market_router
from app.modules.portfolios.router import router as portfolio_router
from app.modules.reports.router import router as reports_router
from app.modules.simulations.router import router as simulations_router

app = FastAPI(title="Atlas Portfolio API", version="1.0.0")
register_application_errors(app)


@app.get("/health/ready", tags=["health"])
def readiness():
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except SQLAlchemyError:
        return JSONResponse(status_code=503, content={"status": "unavailable", "database": "unavailable"})
    return {"status": "ready", "database": "connected"}


app.include_router(identity_router)
app.include_router(portfolio_router)
app.include_router(market_router)
app.include_router(analytics_router)
app.include_router(imports_router)
app.include_router(simulations_router)
app.include_router(reports_router)
