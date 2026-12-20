from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field


class SaleCreate(BaseModel):
    product_id: str
    customer_id: str | None = None
    quantity: int = Field(..., gt=0)
    unit_price: Decimal = Field(..., ge=0)
    notes: str | None = None
    payment_method: str | None = "cash"
    amount_paid: Decimal | None = None


class SaleRefund(BaseModel):
    quantity: int | None = Field(None, gt=0)   # default: all that isn't refunded yet
    reason: Literal["returned", "damaged", "wrong_item", "mistake", "other"]
    note: str | None = Field(None, max_length=500)
    # How the money was given back (default: as it was paid).
    payment_method: Literal["cash", "mtn", "airtel", "bank", "card"] | None = None


class SaleUpdate(BaseModel):
    product_id: str | None = None
    customer_id: str | None = None
    quantity: int | None = Field(None, gt=0)
    unit_price: Decimal | None = Field(None, ge=0)
    notes: str | None = None
    payment_method: str | None = None
    amount_paid: Decimal | None = None
