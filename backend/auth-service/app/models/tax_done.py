from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, Column, DateTime, ForeignKey, String
from sqlalchemy.dialects.postgresql import UUID

from app.db.base import Base


def _now():
    return datetime.now(timezone.utc)


class TaxDone(Base):
    """The tax work done for one client in one month: which taxes are
    finished, and whether the client as a whole is. A table of its own
    (nothing existing changes)."""
    __tablename__ = "tax_done"

    client_id = Column(UUID(as_uuid=True), ForeignKey("tax_clients.id", ondelete="CASCADE"), primary_key=True)
    month = Column(String(7), primary_key=True)      # YYYY-MM
    taxes = Column(JSON, nullable=False, default=list)  # the finished ones, as in tax_clients.tax_types
    complete = Column(Boolean, nullable=False, default=False)
    # Who finished each tax and when: {tax: {"by": name, "at": iso}}. Empty for
    # taxes marked before this was kept.
    marks = Column(JSON, nullable=True)
    # Who touched it last; the name is kept if their account is deleted.
    by_id = Column(UUID(as_uuid=True), nullable=True)
    by_name = Column(String(255), nullable=True)
    at = Column(DateTime(timezone=True), nullable=False, default=_now)
