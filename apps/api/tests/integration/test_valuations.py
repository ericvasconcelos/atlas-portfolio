from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy.exc import IntegrityError

from app.database import SessionLocal
from app.models import FxObservation, Instrument, LedgerEntry, Portfolio, PriceObservation
from app.seed_demo import seed
from app.modules.analytics.valuation import create_valuation_snapshot, valuation_snapshot_json


def at(day: int, hour: int = 21, minute: int = 0) -> datetime:
    return datetime(2026, 12, day, hour, minute, tzinfo=timezone.utc)


def create_portfolio_data(identity, *, price_revisions=(), stale_price=False):
    symbol = f"V{uuid4().hex[:7].upper()}"
    with SessionLocal.begin() as db:
        portfolio = Portfolio(
            organization_id=identity["organization_id"],
            owner_user_id=identity["user_id"],
            name=f"Valuation {symbol}",
            base_currency="BRL",
            version=8,
        )
        db.add(portfolio)
        db.flush()
        db.add(Instrument(
            symbol=symbol,
            name="Synthetic Valuation Fixture",
            currency="BRL",
            quantity_precision=8,
            active=True,
        ))
        db.flush()

        entries = [
            LedgerEntry(
                portfolio_id=portfolio.id,
                organization_id=identity["organization_id"],
                actor_id=identity["user_id"],
                sequence=1,
                kind="deposit",
                currency="BRL",
                cash_delta=Decimal("100.00"),
                fees=Decimal("0"),
                cost_basis=Decimal("0"),
                realized_pnl=Decimal("0"),
                effective_at=at(1, 12),
                source="manual",
            ),
            LedgerEntry(
                portfolio_id=portfolio.id,
                organization_id=identity["organization_id"],
                actor_id=identity["user_id"],
                sequence=2,
                kind="purchase",
                currency="BRL",
                cash_delta=Decimal("-30.00"),
                instrument=symbol,
                quantity=Decimal("3"),
                unit_price=Decimal("10"),
                fees=Decimal("0"),
                cost_basis=Decimal("30.00"),
                realized_pnl=Decimal("0"),
                effective_at=at(2, 12),
                source="manual",
            ),
            LedgerEntry(
                portfolio_id=portfolio.id,
                organization_id=identity["organization_id"],
                actor_id=identity["user_id"],
                sequence=3,
                kind="sale",
                currency="BRL",
                cash_delta=Decimal("14.00"),
                instrument=symbol,
                quantity=Decimal("1"),
                unit_price=Decimal("15"),
                fees=Decimal("1.00"),
                cost_basis=Decimal("10.00"),
                realized_pnl=Decimal("4.00"),
                effective_at=at(3, 12),
                source="manual",
            ),
            LedgerEntry(
                portfolio_id=portfolio.id,
                organization_id=identity["organization_id"],
                actor_id=identity["user_id"],
                sequence=4,
                kind="deposit",
                currency="BRL",
                cash_delta=Decimal("50.00"),
                fees=Decimal("0"),
                cost_basis=Decimal("0"),
                realized_pnl=Decimal("0"),
                effective_at=at(4, 23),
                source="manual",
            ),
        ]
        db.add_all(entries)
        for reference_at, known_at, version, price in price_revisions:
            db.add(PriceObservation(
                instrument=symbol,
                price=Decimal(price),
                currency="BRL",
                source="Integration synthetic fixture",
                reference_date=reference_at,
                version=version,
                quality="fictional",
                created_at=known_at,
            ))
        if stale_price:
            db.add(PriceObservation(
                instrument=symbol,
                price=Decimal("12.00"),
                currency="BRL",
                source="Integration synthetic fixture",
                reference_date=at(1),
                version=1,
                quality="fictional",
                created_at=at(1, 22),
            ))
        db.flush()
        return portfolio.id, symbol, [entry.id for entry in entries]


def create_snapshot(portfolio_id, actor_id, valuation_at, knowledge_cutoff):
    with SessionLocal.begin() as db:
        portfolio = db.get(Portfolio, portfolio_id)
        run, replayed = create_valuation_snapshot(
            db,
            portfolio=portfolio,
            actor_id=actor_id,
            valuation_at=valuation_at,
            knowledge_cutoff=knowledge_cutoff,
        )
        serialized = valuation_snapshot_json(db, run)
        return run.id, replayed, serialized


def test_historical_cash_positions_and_manifest_replay(identity):
    reference_at = at(3)
    portfolio_id, symbol, entry_ids = create_portfolio_data(
        identity,
        price_revisions=((reference_at, at(3, 21, 30), 1, "12.00"),),
    )

    first_id, replayed, snapshot = create_snapshot(
        portfolio_id, identity["user_id"], at(3, 22), at(3, 23)
    )
    replay_id, replayed_again, replay = create_snapshot(
        portfolio_id, identity["user_id"], at(3, 22), at(3, 23)
    )

    assert replayed is False
    assert replayed_again is True
    assert first_id == replay_id
    assert snapshot["cash"] == "84.00"
    assert snapshot["position_value"] == "24.00"
    assert snapshot["portfolio_value"] == "108.00"
    assert snapshot["manifest"]["ledger_entry_ids"] == entry_ids[:3]
    assert snapshot["manifest"]["coverage"] == {symbol: []}
    assert snapshot["manifest_hash"] == replay["manifest_hash"]
    position = snapshot["positions"][0]
    assert position["instrument"] == symbol
    assert position["quantity"] == "2.00000000"
    assert position["cost_basis"] == "20.00"
    assert position["price_version"] == 1
    assert position["fx_rate"] is None
    assert position["fx_observation_id"] is None
    assert position["market_value_native"] == "24.00"
    assert position["market_value_base"] == "24.00"


def test_price_revision_selection_respects_knowledge_cutoff(identity):
    reference_at = at(3)
    portfolio_id, symbol, _ = create_portfolio_data(
        identity,
        price_revisions=(
            (reference_at, at(3, 21, 30), 1, "12.00"),
            (reference_at, at(3, 23), 2, "15.00"),
        ),
    )

    _, _, before_revision = create_snapshot(
        portfolio_id, identity["user_id"], at(3, 22), at(3, 22)
    )
    _, _, after_revision = create_snapshot(
        portfolio_id, identity["user_id"], at(3, 22), at(3, 23, 30)
    )

    assert before_revision["positions"][0]["instrument"] == symbol
    assert before_revision["positions"][0]["price"] == "12.0000000000"
    assert before_revision["positions"][0]["price_version"] == 1
    assert before_revision["position_value"] == "24.00"
    assert after_revision["positions"][0]["price"] == "15.0000000000"
    assert after_revision["positions"][0]["price_version"] == 2
    assert after_revision["position_value"] == "30.00"
    assert before_revision["manifest_hash"] != after_revision["manifest_hash"]
    assert len(after_revision["manifest"]["price_observations"]) == 1


def test_stale_price_preserves_native_value_and_withholds_total(identity):
    portfolio_id, _, _ = create_portfolio_data(identity, stale_price=True)

    _, _, snapshot = create_snapshot(
        portfolio_id, identity["user_id"], at(4, 22), at(4, 23)
    )

    assert snapshot["cash"] == "84.00"
    assert snapshot["completeness"] == "incomplete"
    assert snapshot["position_value"] is None
    assert snapshot["portfolio_value"] is None
    assert snapshot["positions"][0]["market_value_native"] == "24.00"
    assert snapshot["positions"][0]["market_value_base"] == "24.00"
    assert snapshot["positions"][0]["issues"] == ["stale_price"]


def test_missing_price_preserves_cash_and_marks_position_incomplete(identity):
    portfolio_id, symbol, _ = create_portfolio_data(identity)

    _, _, snapshot = create_snapshot(
        portfolio_id, identity["user_id"], at(4, 22), at(4, 23)
    )

    assert snapshot["cash"] == "84.00"
    assert snapshot["completeness"] == "incomplete"
    assert snapshot["position_value"] is None
    assert snapshot["portfolio_value"] is None
    assert snapshot["manifest"]["coverage"] == {symbol: ["missing_price"]}
    assert snapshot["positions"][0]["price"] is None
    assert snapshot["positions"][0]["price_version"] is None
    assert snapshot["positions"][0]["price_source"] is None
    assert snapshot["positions"][0]["market_value_native"] is None
    assert snapshot["positions"][0]["issues"] == ["missing_price"]


def test_missing_instrument_preserves_cash_and_marks_position_incomplete(identity):
    missing_symbol = "MISSING"
    with SessionLocal.begin() as db:
        portfolio = Portfolio(
            organization_id=identity["organization_id"],
            owner_user_id=identity["user_id"],
            name="Missing instrument valuation fixture",
            base_currency="BRL",
            version=1,
        )
        db.add(portfolio)
        db.flush()
        db.add_all([
            LedgerEntry(
                portfolio_id=portfolio.id,
                organization_id=identity["organization_id"],
                actor_id=identity["user_id"],
                sequence=1,
                kind="deposit",
                currency="BRL",
                cash_delta=Decimal("100.00"),
                fees=Decimal("0"),
                cost_basis=Decimal("0"),
                realized_pnl=Decimal("0"),
                effective_at=at(2, 12),
                source="manual",
            ),
            LedgerEntry(
                portfolio_id=portfolio.id,
                organization_id=identity["organization_id"],
                actor_id=identity["user_id"],
                sequence=2,
                kind="purchase",
                currency="BRL",
                cash_delta=Decimal("-30.00"),
                instrument=missing_symbol,
                quantity=Decimal("3"),
                unit_price=Decimal("10.00"),
                fees=Decimal("0"),
                cost_basis=Decimal("30.00"),
                realized_pnl=Decimal("0"),
                effective_at=at(2, 13),
                source="manual",
            ),
        ])
        portfolio_id = portfolio.id

    _, _, snapshot = create_snapshot(portfolio_id, identity["user_id"], at(3), at(3, 22))

    assert snapshot["cash"] == "70.00"
    assert snapshot["completeness"] == "incomplete"
    assert snapshot["position_value"] is None
    assert snapshot["portfolio_value"] is None
    assert snapshot["manifest"]["coverage"] == {missing_symbol: ["missing_instrument"]}
    assert snapshot["positions"][0]["instrument"] == missing_symbol
    assert snapshot["positions"][0]["market_value_native"] is None
    assert snapshot["positions"][0]["issues"] == ["missing_instrument"]


def test_demo_seed_keeps_usd_fixture_inactive_and_marks_series_synthetic():
    seed()

    usd_series_dates = (at(2), at(3), at(4))
    return_series_dates = (
        datetime(2026, 11, 30, 21, tzinfo=timezone.utc),
        at(1),
    )
    with SessionLocal() as db:
        instrument = db.get(Instrument, "SYNUSD")
        prices = list(db.query(PriceObservation).filter_by(instrument="SYNUSD").all())
        return_instrument = db.get(Instrument, "SYNRET")
        return_prices = list(db.query(PriceObservation).filter_by(instrument="SYNRET").all())
        fx_observations = list(
            db.query(FxObservation)
            .filter_by(base_currency="USD", quote_currency="BRL")
            .filter(FxObservation.reference_date.in_(usd_series_dates))
            .order_by(FxObservation.reference_date)
            .all()
        )
        return_fx_observations = list(
            db.query(FxObservation)
            .filter_by(base_currency="USD", quote_currency="BRL")
            .filter(FxObservation.reference_date.in_(return_series_dates))
            .order_by(FxObservation.reference_date)
            .all()
        )

    assert instrument is not None
    assert instrument.currency == "USD"
    assert instrument.active is False
    assert return_instrument is not None
    assert return_instrument.currency == "USD"
    assert return_instrument.active is False
    assert len(prices) == 3
    assert all("synthetic" in row.source.lower() for row in prices)
    assert len(return_prices) == 2
    assert [row.price for row in sorted(return_prices, key=lambda row: row.reference_date)] == [
        Decimal("10.0000000000"),
        Decimal("12.5000000000"),
    ]
    assert len(fx_observations) == 3
    assert all("synthetic" in row.source.lower() for row in fx_observations)
    assert [row.rate for row in fx_observations] == [
        Decimal("5.1000000000"),
        Decimal("5.1500000000"),
        Decimal("5.2000000000"),
    ]
    assert len(return_fx_observations) == 2
    assert [row.rate for row in return_fx_observations] == [
        Decimal("5.0000000000"),
        Decimal("5.4400000000"),
    ]
    assert all("return attribution" in row.source.lower() for row in return_fx_observations)


def test_market_observations_reject_nonpositive_values_and_revisions():
    invalid_fx_cases = (
        {"rate": Decimal("0"), "version": 1},
        {"rate": Decimal("5.0"), "version": 0},
    )
    for invalid in invalid_fx_cases:
        with pytest.raises(IntegrityError):
            with SessionLocal.begin() as db:
                db.add(FxObservation(
                    base_currency="USD",
                    quote_currency="BRL",
                    rate=invalid["rate"],
                    source="Invalid test observation",
                    reference_date=at(4),
                    version=invalid["version"],
                    quality="fictional",
                ))
