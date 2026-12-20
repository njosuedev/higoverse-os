"""Tax declarations of the business. The owner, an admin or the manager
enters them; the accountant only reads them. Whether one is current, late,
unpaid or fully paid follows from its dates and amounts, worked out by the
app from today's date: nothing here goes stale overnight."""
import re
from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.security import get_current_user, require_expense_access
from app.db.database import get_db
from app.models.declaration import TaxDeclaration

router = APIRouter(prefix="/declarations", tags=["Tax declarations"])

WRITE_ROLES = {"owner", "admin", "manager"}
_PERIOD = re.compile(r"^20\d{2}(-(0[1-9]|1[0-2]|Q[1-4]))?$")
_MAX = Decimal("100000000000")


def require_write(user: dict = Depends(get_current_user)) -> dict:
    if user.get("role") not in WRITE_ROLES:
        raise HTTPException(status_code=403, detail="Only the owner or a manager can enter tax declarations.")
    if not user.get("shop_id"):
        raise HTTPException(status_code=400, detail="You need a business first.")
    return user


class DeclarationIn(BaseModel):
    tax_type:    str = Field(..., min_length=2, max_length=60)
    period:      str
    due_date:    date
    declared_on: date | None = None
    amount:      Decimal = Field(Decimal("0"), ge=0, le=_MAX, decimal_places=2)
    paid:        Decimal = Field(Decimal("0"), ge=0, le=_MAX, decimal_places=2)
    reference:   str | None = Field(None, max_length=100)
    notes:       str | None = Field(None, max_length=1000)

    @field_validator("tax_type", "reference", "notes", mode="before")
    @classmethod
    def tidy(cls, v):
        return (" ".join(v.split()) or None) if isinstance(v, str) else v

    @field_validator("period")
    @classmethod
    def valid_period(cls, v: str) -> str:
        if not _PERIOD.match(v):
            raise ValueError("The period must be a month (2026-11), a quarter (2026-Q3) or a year (2026).")
        return v

    @model_validator(mode="after")
    def payment_fits(self):
        if self.paid > 0 and not self.declared_on:
            raise ValueError("Enter the day it was declared before a payment.")
        if self.paid > self.amount:
            raise ValueError("The amount paid is more than the amount to pay.")
        return self


def _fmt(d: TaxDeclaration) -> dict:
    return {
        "id": d.id, "tax_type": d.tax_type, "period": d.period,
        "due_date": d.due_date.isoformat(),
        "declared_on": d.declared_on.isoformat() if d.declared_on else None,
        "amount": float(d.amount or 0), "paid": float(d.paid or 0),
        "reference": d.reference, "notes": d.notes,
        "entered_by": d.updated_by_name or d.created_by_name,
    }


def _mine(db: Session, declaration_id: str, shop_id: str) -> TaxDeclaration:
    d = db.query(TaxDeclaration).filter(TaxDeclaration.id == declaration_id, TaxDeclaration.shop_id == shop_id).first()
    if not d:
        raise HTTPException(status_code=404, detail="Declaration not found")
    return d


def _save(db: Session, d: TaxDeclaration) -> dict:
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="This tax is already entered for this period.")
    db.refresh(d)
    return {"success": True, "data": _fmt(d)}


@router.get("")
def list_declarations(db: Session = Depends(get_db), user: dict = Depends(require_expense_access)):
    if not user["shop_id"]:
        return {"success": True, "data": []}
    rows = (db.query(TaxDeclaration).filter(TaxDeclaration.shop_id == user["shop_id"])
            .order_by(TaxDeclaration.due_date.desc(), TaxDeclaration.tax_type).limit(2000).all())
    return {"success": True, "data": [_fmt(d) for d in rows]}


@router.post("")
def add_declaration(body: DeclarationIn, db: Session = Depends(get_db), user: dict = Depends(require_write)):
    d = TaxDeclaration(shop_id=user["shop_id"], created_by=user["user_id"], created_by_name=user.get("name"), **body.model_dump())
    db.add(d)
    return _save(db, d)


@router.put("/{declaration_id}")
def update_declaration(declaration_id: str, body: DeclarationIn, db: Session = Depends(get_db), user: dict = Depends(require_write)):
    d = _mine(db, declaration_id, user["shop_id"])
    for k, v in body.model_dump().items():
        setattr(d, k, v)
    d.updated_by_name = user.get("name")
    return _save(db, d)


@router.delete("/{declaration_id}")
def delete_declaration(declaration_id: str, db: Session = Depends(get_db), user: dict = Depends(require_write)):
    db.delete(_mine(db, declaration_id, user["shop_id"]))
    db.commit()
    return {"success": True}
