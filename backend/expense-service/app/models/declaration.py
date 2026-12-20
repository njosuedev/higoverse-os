"""A company's tax declarations: which tax, for which period, when it is due,
when it was declared and what has been paid. Entered by the manager (or the
owner); the accountant reads them (routes/declarations.py)."""
import uuid

from sqlalchemy import Column, Date, DateTime, Numeric, String, Text, UniqueConstraint
from sqlalchemy.sql import func

from app.db.database import Base


class TaxDeclaration(Base):
    __tablename__ = "tax_declarations"
    # One declaration per tax and period in a business.
    __table_args__ = (UniqueConstraint("shop_id", "tax_type", "period", name="ux_tax_declarations_shop_tax_period"),)

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    shop_id = Column(String, index=True, nullable=False)
    tax_type = Column(String(60), nullable=False)          # a code of the web app's list ("vat"), or a name
    period = Column(String(7), nullable=False)             # "2026-11", "2026-Q3" or "2026"
    due_date = Column(Date, nullable=False)
    declared_on = Column(Date, nullable=True)              # empty: not declared yet
    amount = Column(Numeric(14, 2), nullable=False, default=0)
    paid = Column(Numeric(14, 2), nullable=False, default=0)
    reference = Column(String(100), nullable=True)
    notes = Column(Text, nullable=True)

    created_by = Column(String, nullable=False)
    created_by_name = Column(String(150), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_by_name = Column(String(150), nullable=True)
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), nullable=True)
