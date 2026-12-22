"""Higoverse's daily income other than tax clients' fees (a service, a sale,
a one-off job…). Every Higoverse employee and the admin may record it; every
one of them lists what the whole team recorded. An employee corrects and
deletes only their own; the admin any. It counts as income in the admin's Expenses summary.

GET    /hv-incomes?month=YYYY-MM     that month's, newest recorded first
POST   /hv-incomes
PATCH  /hv-incomes/{id}              a staff member: only what they recorded
DELETE /hv-incomes/{id}              the same
"""
import uuid as _uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.api.v1.admin import _audit, require_platform
from app.api.v1.tax_income import _period
from app.core.notify import tell_admins, tell_recorder
from app.db.deps import get_db
from app.models.hv_income import HvIncome
from app.models.user import User

router = APIRouter()


class IncomeIn(BaseModel):
    received_on: date
    description: str = Field(..., min_length=1, max_length=255)
    payer: Optional[str] = Field(None, max_length=255)
    amount: Decimal = Field(..., gt=0, le=Decimal("1000000000"))
    method: Optional[Literal["cash", "mtn", "bank"]] = None
    reference: Optional[str] = Field(None, max_length=100)
    notes: Optional[str] = Field(None, max_length=1000)

    @field_validator("description", "payer", "reference", "notes", mode="before")
    @classmethod
    def _tidy(cls, v):
        if v is None:
            return None
        v = " ".join(str(v).split())
        return v or None

    @field_validator("received_on")
    @classmethod
    def _not_future(cls, v: date):
        if v > date.today() + timedelta(days=1):   # a day of slack for time zones
            raise ValueError("The day can't be in the future")
        return v


def _fmt(x: HvIncome, me: User) -> dict:
    """[x] for this person: a colleague's entry comes without its notes."""
    mine = x.created_by == me.email
    return {
        "id": str(x.id), "received_on": x.received_on.isoformat(), "period": x.period, "description": x.description,
        "payer": x.payer, "amount": float(x.amount), "method": x.method, "reference": x.reference, "notes": x.notes if mine or me.role == "admin" else None,
        "mine": mine,
        "created_by": x.created_by, "created_by_name": x.created_by_name,
        "created_at": x.created_at.isoformat() if x.created_at else None,
    }


@router.get("/hv-incomes")
def list_incomes(month: Optional[str] = None, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    month = _period(month) if month else date.today().strftime("%Y-%m")
    rows = db.query(HvIncome).filter(HvIncome.period == month).order_by(HvIncome.created_at.desc()).limit(1000).all()
    return {"success": True, "data": [_fmt(x, me) for x in rows]}


@router.post("/hv-incomes", status_code=201)
def record_income(body: IncomeIn, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    if not body.description:
        raise HTTPException(status_code=422, detail="Say what the income was for")
    x = HvIncome(received_on=body.received_on, period=body.received_on.strftime("%Y-%m"), description=body.description,
                 payer=body.payer, amount=body.amount, method=body.method, reference=body.reference, notes=body.notes,
                 created_by=me.email, created_by_name=me.name or me.email)
    db.add(x)
    db.flush()
    _audit(db, me, "income.create", "income", x.id, x.description, amount=float(x.amount), day=x.received_on.isoformat())
    tell_admins(db, me, "income_new", x.description)
    db.commit()
    db.refresh(x)
    return {"success": True, "data": _fmt(x, me)}


def _get(db: Session, income_id: str, me: User) -> HvIncome:
    """The income, if this person may touch it (staff: only their own)."""
    try:
        x = db.query(HvIncome).filter(HvIncome.id == _uuid.UUID(income_id)).first()
    except ValueError:
        x = None
    if not x or (me.role != "admin" and x.created_by != me.email):
        raise HTTPException(status_code=404, detail="Income not found")
    return x


@router.patch("/hv-incomes/{income_id}")
def edit_income(income_id: str, body: IncomeIn, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    x = _get(db, income_id, me)
    if not body.description:
        raise HTTPException(status_code=422, detail="Say what the income was for")
    fields = ("received_on", "description", "payer", "amount", "method", "reference", "notes")
    before = {k: getattr(x, k) for k in fields}
    for k in fields:
        setattr(x, k, getattr(body, k))
    x.period = x.received_on.strftime("%Y-%m")
    norm = lambda v: float(v) if isinstance(v, Decimal) else v if v is None else str(v)  # noqa: E731
    changed = {k: [norm(before[k]), norm(getattr(x, k))] for k in fields if norm(before[k]) != norm(getattr(x, k))}
    if changed:
        _audit(db, me, "income.edit", "income", x.id, x.description, changes=changed)
        if x.created_by == me.email:
            tell_admins(db, me, "income_edit", x.description)
        else:
            tell_recorder(db, me, "income_fixed", x.description, x.created_by)
    db.commit()
    db.refresh(x)
    return {"success": True, "data": _fmt(x, me)}


@router.delete("/hv-incomes/{income_id}")
def delete_income(income_id: str, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    x = _get(db, income_id, me)
    _audit(db, me, "income.delete", "income", x.id, x.description, amount=float(x.amount), day=x.received_on.isoformat())
    if x.created_by == me.email:
        tell_admins(db, me, "income_own_deleted", x.description)
    else:
        tell_recorder(db, me, "income_deleted", x.description, x.created_by)
    db.delete(x)
    db.commit()
    return {"success": True}
