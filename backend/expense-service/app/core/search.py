"""The search box of the Expenses and Income pages, run on the server.

The list, its totals and the printed reports all use the same filter, so the
total shown for a search is the total of every matching record, not of the
page on screen.
"""
from sqlalchemy import or_


def _like(text: str) -> str:
    # The words as typed: % and _ are letters here, not wildcards.
    esc = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{esc}%"


def text_filter(search: str | None, columns, extra=()):
    """A condition matching `search` in any of `columns` (case ignored),
    or None when there is nothing to search. `extra`: more conditions that
    also count as a match (e.g. a category whose name contains the words)."""
    q = " ".join((search or "").split())[:100]
    if not q:
        return None
    pattern = _like(q)
    return or_(*[c.ilike(pattern, escape="\\") for c in columns], *extra)
