"""Expenses and income paid in another currency (US dollars, Chinese yuan).

`amount` is always in the business's own currency (Rwandan francs), so every
total, report and ledger keeps adding the same money. A record paid in USD
or CNY also keeps what was really paid: `currency`, `foreign_amount` and the
`exchange_rate` used (francs for one unit), and its `amount` is
foreign_amount × exchange_rate. Empty `currency` (older rows) = francs.
"""
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

from fastapi import HTTPException

Currency = Literal["RWF", "USD", "CNY"]
FOREIGN = ("USD", "CNY")
FIELDS = ("currency", "foreign_amount", "exchange_rate")

MAX_AMOUNT = Decimal("100000000000")
MAX_RATE = Decimal("1000000")


def currency_fields(currency: str | None, foreign_amount, exchange_rate, amount) -> dict:
    """The values to store: amount in francs and, when paid in USD or CNY,
    what was paid and at which rate. Refuses a foreign currency without its
    amount and rate."""
    if currency not in FOREIGN:
        return {"amount": amount, "currency": None, "foreign_amount": None, "exchange_rate": None}
    if not foreign_amount or not exchange_rate:
        raise HTTPException(status_code=422, detail=f"Give the amount in {currency} and the exchange rate")
    fa, rate = Decimal(str(foreign_amount)), Decimal(str(exchange_rate))
    if fa <= 0 or rate <= 0:
        raise HTTPException(status_code=422, detail="The amount and the exchange rate must be above 0")
    rwf = (fa * rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if rwf > MAX_AMOUNT:
        raise HTTPException(status_code=422, detail="The amount is too large")
    return {"amount": rwf, "currency": currency, "foreign_amount": fa, "exchange_rate": rate}


def apply_update(row, changes: dict) -> None:
    """Folds the currency of an edit into `changes` (amount included). An
    edit from an older app that only sends a new amount turns the record
    into francs, since its USD/CNY amount would no longer match."""
    if any(k in changes for k in FIELDS):
        cur = changes.pop("currency", row.currency)
        fa = changes.pop("foreign_amount", row.foreign_amount)
        rate = changes.pop("exchange_rate", row.exchange_rate)
        changes.update(currency_fields(cur, fa, rate, changes.get("amount", row.amount)))
    elif row.currency and "amount" in changes and Decimal(str(changes["amount"])) != Decimal(str(row.amount)):
        changes.update(currency=None, foreign_amount=None, exchange_rate=None)


def fmt(row) -> dict:
    foreign = row.currency in FOREIGN and row.foreign_amount is not None
    return {
        "currency": row.currency if foreign else "RWF",
        "foreign_amount": float(row.foreign_amount) if foreign else None,
        "exchange_rate": float(row.exchange_rate) if foreign and row.exchange_rate is not None else None,
    }


def copy(src) -> dict:
    """The currency fields of one record, for moving it between Expenses and Income."""
    return {k: getattr(src, k, None) for k in FIELDS}
