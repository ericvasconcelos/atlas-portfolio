from datetime import date, datetime

from app.formatting import as_utc


MARKET_CALENDAR = "synthetic-weekdays-no-holidays-v1"
MAX_FRESHNESS_BUSINESS_DAYS = 2


def business_day_age(reference_at: datetime, valuation_at: datetime) -> int:
    """Count synthetic weekdays after the reference date through valuation date."""
    reference_day = as_utc(reference_at).date()
    valuation_day = as_utc(valuation_at).date()
    if valuation_day < reference_day:
        raise ValueError("Reference time cannot be later than valuation time")

    age = 0
    current = date.fromordinal(reference_day.toordinal() + 1)
    while current <= valuation_day:
        if current.weekday() < 5:
            age += 1
        current = date.fromordinal(current.toordinal() + 1)
    return age


def observation_is_fresh(reference_at: datetime, valuation_at: datetime) -> bool:
    return business_day_age(reference_at, valuation_at) <= MAX_FRESHNESS_BUSINESS_DAYS
