import uuid
from datetime import datetime, timezone

from sqlalchemy import Column, Date, DateTime, Numeric, String, Text
from sqlalchemy.dialects.postgresql import UUID

from app.db.base import Base


def _now():
    return datetime.now(timezone.utc)


class HvIncome(Base):
    """Money Higoverse received that isn't a tax client's monthly fee: a
    service, a sale, a one-off job… recorded day by day by its staff or the
    admin, and counted in the month of the day it came in. A table of its own
    (nothing existing changes)."""
    __tablename__ = "hv_incomes"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    received_on = Column(Date, nullable=False, index=True)
    period = Column(String(7), nullable=False, index=True)          # month of received_on, YYYY-MM
    description = Column(String(255), nullable=False)               # what it was for
    payer = Column(String(255), nullable=True)                      # who paid
    amount = Column(Numeric(14, 2), nullable=False)
    method = Column(String(10), nullable=True)                      # cash | mtn | bank
    reference = Column(String(100), nullable=True)
    notes = Column(Text, nullable=True)
    created_by = Column(String(255), nullable=True)                 # email of who recorded it
    created_by_name = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_now)
