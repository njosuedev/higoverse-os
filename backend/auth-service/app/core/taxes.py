"""The taxes a company can be registered for: codes of the web app's list
(TAX_TYPES in apps/web/lib/admin-api.ts, keep in sync), or another by name."""

from datetime import date

TAX_TYPES = ("vat", "paye", "rssb", "cit", "pit", "qit", "wht", "excise", "rental", "property", "trading")


def clean_taxes(v) -> list[str]:
    """Codes in our list's order, then other taxes by name; no repeats."""
    codes, others = set(), {}
    for x in v or []:
        x = " ".join(x.split())
        if len(x) > 60:
            raise ValueError("A tax name can have at most 60 characters")
        if x.lower() in TAX_TYPES:
            codes.add(x.lower())
        elif x:
            others.setdefault(x.lower(), x)
    return [c for c in TAX_TYPES if c in codes] + list(others.values())


def clean_tax_dates(v) -> dict:
    """When each tax started and closed: {"vat": {"start": "2026-03-27",
    "end": None}}. Taxes without any date are left out."""
    out = {}
    for tax, d in (v or {}).items():
        names = clean_taxes([tax])
        start, end = d.get("start") or None, d.get("end") or None
        for x in (start, end):
            if x is not None:
                try:
                    date.fromisoformat(x)
                except ValueError:
                    raise ValueError("Dates must be YYYY-MM-DD.")
        if start and end and end < start:
            raise ValueError("A tax can't close before it starts.")
        if names and (start or end):
            out[names[0]] = {"start": start, "end": end}
    return out


def tax_dates_of(shop) -> dict:
    """The dates of the taxes the company is registered for now."""
    return {k: v for k, v in (shop.tax_dates or {}).items() if k in (shop.tax_types or [])}
