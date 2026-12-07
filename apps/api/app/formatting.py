from datetime import datetime, timezone
from decimal import Decimal


def decimal_string(value: Decimal | None) -> str | None:
    return format(value, "f") if value is not None else None


def as_utc(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("Valuation timestamps must include a timezone")
    return value.astimezone(timezone.utc)


def utc_isoformat(value: datetime) -> str:
    return as_utc(value).isoformat()
