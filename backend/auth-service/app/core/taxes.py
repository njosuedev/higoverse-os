"""The taxes a company can be registered for: codes of the web app's list
(TAX_TYPES in apps/web/lib/admin-api.ts, keep in sync), or another by name."""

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
