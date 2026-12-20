import uuid
from sqlalchemy import JSON, Column, String, Integer, Numeric, DateTime, Text
from sqlalchemy.sql import func
from app.db.database import Base


class Sale(Base):
    __tablename__ = "sales"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    shop_id = Column(String, index=True, nullable=False)
    product_id = Column(String, index=True, nullable=False)
    customer_id = Column(String, index=True, nullable=True)

    product_name = Column(String, nullable=True)

    quantity = Column(Integer, nullable=False)
    unit_price = Column(Numeric(12, 2), nullable=False)
    cost_at_sale = Column(Numeric(12, 2), nullable=True)
    total_amount = Column(Numeric(12, 2), nullable=False)
    profit = Column(Numeric(12, 2), nullable=True)

    notes = Column(Text, nullable=True)
    payment_method = Column(String(20), nullable=True)
    amount_paid = Column(Numeric(12, 2), nullable=True)
    # Refunds (core/refunds.py): a sale is never deleted. A refund is a row of
    # its own, with negative amounts, pointing at the sale it gives back.
    refund_of = Column(String, index=True, nullable=True)
    refund_reason = Column(String(20), nullable=True)
    refunded_by = Column(String(150), nullable=True)
    released = Column(JSON, nullable=True)       # the car's reservation and deposits the refund took off
    refunded_quantity = Column(Integer, nullable=False, default=0, server_default="0")  # on the sale: given back so far

    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
