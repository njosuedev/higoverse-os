import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, Date, DateTime, Numeric, String, Text
from sqlalchemy.dialects.postgresql import UUID

from app.db.base import Base


def _now():
    return datetime.now(timezone.utc)


class HvEmployee(Base):
    """Someone who works for Higoverse itself, with the salary agreed each
    month (Rwf). Platform admin only; a table of its own (nothing existing
    changes). The names and salaries live only in the database."""
    __tablename__ = "hv_employees"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(String(255), nullable=False)
    position = Column(String(120), nullable=True)
    phone = Column(String(20), nullable=True)
    monthly_salary = Column(Numeric(14, 2), nullable=False)
    start_date = Column(Date, nullable=False)        # salary owed from this month
    end_date = Column(Date, nullable=True)           # left Higoverse: owed up to this month
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_now)


class HvExpense(Base):
    """Money Higoverse spent: a salary paid to one of its employees, or any
    other cost (rent, internet, transport…), counted in the month [period]."""
    __tablename__ = "hv_expenses"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    period = Column(String(7), nullable=False, index=True)          # the month it counts for, YYYY-MM
    category = Column(String(20), nullable=False)                   # salary | rent | internet | …
    employee_id = Column(UUID(as_uuid=True), nullable=True, index=True)   # hv_employees.id, for a salary
    description = Column(String(255), nullable=True)
    amount = Column(Numeric(14, 2), nullable=False)
    spent_on = Column(Date, nullable=False)
    method = Column(String(10), nullable=True)                      # cash | mtn | bank
    reference = Column(String(100), nullable=True)
    notes = Column(Text, nullable=True)
    created_by = Column(String(255), nullable=True)                 # admin email
    created_at = Column(DateTime(timezone=True), nullable=False, default=_now)
