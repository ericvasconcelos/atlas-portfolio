from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import select

from app.database import SessionLocal
from app.models import FxObservation, Instrument, Membership, Organization, PriceObservation, User


DEMO_IDENTITIES = [
    {
        "subject": "0ca3a4d8-f60d-4b4e-bc1a-a9f5327c0001",
        "email": "investor@atlas.example",
        "name": "Alex Investor",
        "organization": "atlas-investments",
        "organization_name": "Atlas Investments",
        "role": "investor",
    },
    {
        "subject": "0ca3a4d8-f60d-4b4e-bc1a-a9f5327c0002",
        "email": "analyst@copperpeak.example",
        "name": "Morgan Analyst",
        "organization": "copper-peak",
        "organization_name": "Copper Peak Research",
        "role": "analyst",
    },
]


def seed():
    with SessionLocal.begin() as db:
        organizations = {}
        for data in DEMO_IDENTITIES:
            organization = db.scalar(select(Organization).where(Organization.slug == data["organization"]))
            if organization is None:
                organization = Organization(slug=data["organization"], name=data["organization_name"])
                db.add(organization)
                db.flush()
            organizations[data["organization"]] = organization
            user = db.scalar(select(User).where(User.oidc_subject == data["subject"]))
            if user is None:
                user = User(oidc_subject=data["subject"], email=data["email"], display_name=data["name"])
                db.add(user)
                db.flush()
            membership = db.scalar(select(Membership).where(
                Membership.user_id == user.id,
                Membership.organization_id == organization.id,
            ))
            if membership is None:
                db.add(Membership(user_id=user.id, organization_id=organization.id, role=data["role"], active=True))

        for symbol, name in (("ATLS", "Atlas Demo Fund"), ("RIVR", "River Systems")):
            reference_at = datetime(2026, 12, 4, 21, tzinfo=timezone.utc)
            instrument = db.get(Instrument, symbol)
            if instrument is None:
                instrument = Instrument(symbol=symbol, name=name, currency="BRL", quantity_precision=8, active=True)
                db.add(instrument)
                db.flush()
            price = db.scalar(select(PriceObservation).where(
                PriceObservation.instrument == symbol,
                PriceObservation.reference_date == reference_at,
                PriceObservation.version == 1,
            ))
            if price is None:
                db.add(PriceObservation(
                    instrument=symbol,
                    price=Decimal("12.00"),
                    currency="BRL",
                    source="Atlas fictional fixture v1",
                    reference_date=reference_at,
                    version=1,
                    quality="fictional",
                    created_at=reference_at.replace(hour=22),
                ))

        # This inactive USD instrument exists only to exercise versioned market
        # data and FX conversion. It must never be selectable in the BRL ledger.
        usd_symbol = "SYNUSD"
        usd_instrument = db.get(Instrument, usd_symbol)
        if usd_instrument is None:
            db.add(Instrument(
                symbol=usd_symbol,
                name="Synthetic USD Fixture",
                currency="USD",
                quantity_precision=8,
                active=False,
            ))
            db.flush()
        elif usd_instrument.active:
            usd_instrument.active = False

        synthetic_series = (
            (datetime(2026, 12, 2, 21, tzinfo=timezone.utc), Decimal("100.00"), Decimal("5.10")),
            (datetime(2026, 12, 3, 21, tzinfo=timezone.utc), Decimal("101.25"), Decimal("5.15")),
            (datetime(2026, 12, 4, 21, tzinfo=timezone.utc), Decimal("102.50"), Decimal("5.20")),
        )
        for reference_at, usd_price, usd_brl_rate in synthetic_series:
            known_at = reference_at.replace(hour=22)
            price = db.scalar(select(PriceObservation).where(
                PriceObservation.instrument == usd_symbol,
                PriceObservation.reference_date == reference_at,
                PriceObservation.version == 1,
            ))
            if price is None:
                db.add(PriceObservation(
                    instrument=usd_symbol,
                    price=usd_price,
                    currency="USD",
                    source="Atlas synthetic market fixture v1",
                    reference_date=reference_at,
                    version=1,
                    quality="fictional",
                    created_at=known_at,
                ))
            fx = db.scalar(select(FxObservation).where(
                FxObservation.base_currency == "USD",
                FxObservation.quote_currency == "BRL",
                FxObservation.reference_date == reference_at,
                FxObservation.version == 1,
            ))
            if fx is None:
                db.add(FxObservation(
                    base_currency="USD",
                    quote_currency="BRL",
                    rate=usd_brl_rate,
                    source="Atlas synthetic market fixture v1",
                    reference_date=reference_at,
                    version=1,
                    quality="fictional",
                    created_at=known_at,
                ))

        # These fixed observations isolate the Stage 7 return-attribution
        # example from the general synthetic market series above.
        return_symbol = "SYNRET"
        return_instrument = db.get(Instrument, return_symbol)
        if return_instrument is None:
            db.add(Instrument(
                symbol=return_symbol,
                name="Synthetic Return Attribution Fixture",
                currency="USD",
                quantity_precision=8,
                active=False,
            ))
            db.flush()
        elif return_instrument.active:
            return_instrument.active = False

        return_series = (
            (datetime(2026, 11, 30, 21, tzinfo=timezone.utc), Decimal("10.00"), Decimal("5.00")),
            (datetime(2026, 12, 1, 21, tzinfo=timezone.utc), Decimal("12.50"), Decimal("5.44")),
        )
        for reference_at, usd_price, usd_brl_rate in return_series:
            known_at = reference_at.replace(hour=22)
            price = db.scalar(select(PriceObservation).where(
                PriceObservation.instrument == return_symbol,
                PriceObservation.reference_date == reference_at,
                PriceObservation.version == 1,
            ))
            if price is None:
                db.add(PriceObservation(
                    instrument=return_symbol,
                    price=usd_price,
                    currency="USD",
                    source="Atlas synthetic return attribution fixture v1",
                    reference_date=reference_at,
                    version=1,
                    quality="fictional",
                    created_at=known_at,
                ))
            fx = db.scalar(select(FxObservation).where(
                FxObservation.base_currency == "USD",
                FxObservation.quote_currency == "BRL",
                FxObservation.reference_date == reference_at,
                FxObservation.version == 1,
            ))
            if fx is None:
                db.add(FxObservation(
                    base_currency="USD",
                    quote_currency="BRL",
                    rate=usd_brl_rate,
                    source="Atlas synthetic return attribution fixture v1",
                    reference_date=reference_at,
                    version=1,
                    quality="fictional",
                    created_at=known_at,
                ))
    print("Seeded demo organizations, identities, and labeled synthetic market data.")


if __name__ == "__main__":
    seed()
