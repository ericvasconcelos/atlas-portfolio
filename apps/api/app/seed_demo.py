from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import select

from app.database import SessionLocal
from app.models import Instrument, Membership, Organization, PriceObservation, User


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
            instrument = db.get(Instrument, symbol)
            if instrument is None:
                instrument = Instrument(symbol=symbol, name=name, currency="BRL", quantity_precision=8, active=True)
                db.add(instrument)
                db.flush()
            price = db.scalar(select(PriceObservation).where(
                PriceObservation.instrument == symbol,
                PriceObservation.reference_date == datetime(2026, 12, 4, 21, tzinfo=timezone.utc),
                PriceObservation.version == 1,
            ))
            if price is None:
                db.add(PriceObservation(
                    instrument=symbol,
                    price=Decimal("12.00"),
                    currency="BRL",
                    source="Atlas fictional fixture v1",
                    reference_date=datetime(2026, 12, 4, 21, tzinfo=timezone.utc),
                    version=1,
                    quality="fictional",
                ))
    print("Seeded two demo organizations, identities, and fictional prices.")


if __name__ == "__main__":
    seed()
