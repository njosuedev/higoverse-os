"""Higoverse's own spending: its employees' salaries and its other costs
(rent, internet, transport…), seen month by month next to the income from
tax clients. Platform admin only; every change is noted in the admin
activity log. Names and salaries live only in the database.

GET    /hv-employees                       Higoverse's employees
POST   /hv-employees
PATCH  /hv-employees/{id}
DELETE /hv-employees/{id}                  only one never paid (else set when they left)
GET    /hv-expenses?period=YYYY-MM         the month's expenses
GET    /hv-expenses/summary?period=&months=6   the month's totals and the months before
POST   /hv-expenses
PATCH  /hv-expenses/{id}
DELETE /hv-expenses/{id}
POST   /hv-expenses/pay-salaries           pays what is left of every salary owed for a month

A salary can't be paid more than once for a month: a salary payment is
refused when it would take the employee's month over their salary (or when
they didn't work for Higoverse that month).
"""
import uuid as _uuid
from datetime import date
from decimal import Decimal
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.v1.admin import _audit, require_admin
from app.api.v1.tax_income import _month_end, _period, _shift
from app.core.company import clean_phone
from app.db.deps import get_db
from app.models.hv_expense import HvEmployee, HvExpense
from app.models.hv_income import HvIncome
from app.models.tax_payment import TaxPayment
from app.models.user import User

router = APIRouter()

CATEGORIES = ("salary", "rent", "internet", "utilities", "transport", "equipment", "marketing", "tax", "fees", "other")
Method = Optional[Literal["cash", "mtn", "bank"]]
Amount = Field(..., gt=0, le=Decimal("1000000000"))


def _tidy(v):
    if v is None:
        return None
    v = " ".join(str(v).split())
    return v or None


def _money(v):
    if isinstance(v, str):
        v = v.replace(",", "").replace(" ", "")
        return v or None
    return v


# ── Employees ────────────────────────────────────────────────────────────────

class EmployeeIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    position: Optional[str] = Field(None, max_length=120)
    phone: Optional[str] = None
    monthly_salary: Decimal = Field(..., gt=0, le=Decimal("1000000000"))
    start_date: date
    end_date: Optional[date] = None
    notes: Optional[str] = Field(None, max_length=2000)

    @field_validator("name", "position", "notes", mode="before")
    @classmethod
    def _text(cls, v):
        return _tidy(v)

    @field_validator("monthly_salary", mode="before")
    @classmethod
    def _salary(cls, v):
        return _money(v)

    @field_validator("phone", mode="before")
    @classmethod
    def _phone(cls, v):
        v = _tidy(v)
        return clean_phone(v) if v else None

    @model_validator(mode="after")
    def _dates(self):
        if self.end_date and self.end_date < self.start_date:
            raise ValueError("The date they left can't be before they started")
        return self


class EmployeePatch(EmployeeIn):
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    monthly_salary: Optional[Decimal] = Field(None, gt=0, le=Decimal("1000000000"))
    start_date: Optional[date] = None

    @model_validator(mode="after")
    def _dates(self):
        return self   # checked against the stored dates in the route


def _fmt_emp(e: HvEmployee) -> dict:
    return {
        "id": str(e.id), "name": e.name, "position": e.position, "phone": e.phone,
        "monthly_salary": float(e.monthly_salary), "start_date": e.start_date.isoformat(),
        "end_date": e.end_date.isoformat() if e.end_date else None, "notes": e.notes,
    }


def _owed(e: HvEmployee, period: str) -> float:
    """The salary [e] is owed for [period]: their monthly salary if they
    worked for Higoverse at any time that month."""
    first = date(*map(int, period.split("-")), 1)
    if e.start_date > _month_end(period) or (e.end_date and e.end_date < first):
        return 0.0
    return float(e.monthly_salary)


def _get_emp(db: Session, emp_id) -> HvEmployee:
    try:
        e = db.query(HvEmployee).filter(HvEmployee.id == _uuid.UUID(str(emp_id))).first()
    except ValueError:
        e = None
    if not e:
        raise HTTPException(status_code=404, detail="Employee not found")
    return e


@router.get("/hv-employees")
def employees(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    rows = db.query(HvEmployee).order_by(HvEmployee.end_date.isnot(None), HvEmployee.name).all()
    return {"success": True, "data": [_fmt_emp(e) for e in rows]}


@router.post("/hv-employees", status_code=201)
def add_employee(body: EmployeeIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    e = HvEmployee(**body.model_dump())
    db.add(e)
    db.flush()
    _audit(db, admin, "employee.create", "employee", e.id, e.name, salary=float(e.monthly_salary))
    db.commit()
    db.refresh(e)
    return {"success": True, "data": _fmt_emp(e)}


@router.patch("/hv-employees/{emp_id}")
def edit_employee(emp_id: str, body: EmployeePatch, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    e = _get_emp(db, emp_id)
    before = _fmt_emp(e)
    for k, v in body.model_dump(exclude_unset=True).items():
        if k in ("name", "monthly_salary", "start_date") and v is None:
            continue   # required: left as it is
        setattr(e, k, v)
    if e.end_date and e.end_date < e.start_date:
        raise HTTPException(status_code=422, detail="The date they left can't be before they started")
    after = _fmt_emp(e)
    changed = {k: [before[k], after[k]] for k in before if k != "id" and before[k] != after[k]}
    if changed:
        _audit(db, admin, "employee.edit", "employee", e.id, e.name, changes=changed)
    db.commit()
    db.refresh(e)
    return {"success": True, "data": _fmt_emp(e)}


@router.delete("/hv-employees/{emp_id}")
def delete_employee(emp_id: str, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    e = _get_emp(db, emp_id)
    if db.query(HvExpense.id).filter(HvExpense.employee_id == e.id).first():
        raise HTTPException(status_code=409, detail="Salaries were paid to this employee, so they stay on record. Set the date they left instead.")
    _audit(db, admin, "employee.delete", "employee", e.id, e.name)
    db.delete(e)
    db.commit()
    return {"success": True}


# ── Expenses ─────────────────────────────────────────────────────────────────

class ExpenseIn(BaseModel):
    period: str
    category: Literal[CATEGORIES]  # type: ignore[valid-type]
    employee_id: Optional[str] = None
    description: Optional[str] = Field(None, max_length=255)
    amount: Decimal = Amount
    spent_on: date
    method: Method = None
    reference: Optional[str] = Field(None, max_length=100)
    notes: Optional[str] = Field(None, max_length=1000)

    @field_validator("description", "reference", "notes", "employee_id", mode="before")
    @classmethod
    def _text(cls, v):
        return _tidy(v)

    @field_validator("amount", mode="before")
    @classmethod
    def _amount(cls, v):
        return _money(v)

    @model_validator(mode="after")
    def _shape(self):
        if self.category == "salary" and not self.employee_id:
            raise ValueError("Choose the employee this salary is for")
        if self.category != "salary":
            self.employee_id = None
            if not self.description:
                raise ValueError("Say what the money was spent on")
        return self


def _fmt(x: HvExpense, names: dict | None = None) -> dict:
    return {
        "id": str(x.id), "period": x.period, "category": x.category,
        "employee_id": str(x.employee_id) if x.employee_id else None,
        "employee_name": (names or {}).get(x.employee_id) if x.employee_id else None,
        "description": x.description, "amount": float(x.amount), "spent_on": x.spent_on.isoformat(),
        "method": x.method, "reference": x.reference, "notes": x.notes,
        "created_by": x.created_by, "created_at": x.created_at.isoformat() if x.created_at else None,
    }


def _salary_paid(db: Session, emp_id, period: str, without=None) -> float:
    q = db.query(func.coalesce(func.sum(HvExpense.amount), 0)).filter(
        HvExpense.employee_id == emp_id, HvExpense.period == period, HvExpense.category == "salary")
    if without is not None:
        q = q.filter(HvExpense.id != without)
    return float(q.scalar() or 0)


def _check_salary(db: Session, emp_id: str, period: str, amount: float, without=None) -> HvEmployee:
    """Refuses a salary payment that would take [period] over the employee's
    salary. Their row is locked so two payments sent at once can't both pass."""
    e = _get_emp(db, emp_id)
    db.query(HvEmployee).filter(HvEmployee.id == e.id).with_for_update().first()
    owed = _owed(e, period)
    if owed <= 0:
        raise HTTPException(status_code=409, detail=f"{e.name} didn't work for Higoverse in {period}: no salary is owed for that month.")
    paid = _salary_paid(db, e.id, period, without)
    left = max(0.0, round(owed - paid, 2))
    if amount > left + 0.005:
        if left <= 0:
            raise HTTPException(status_code=409, detail=f"{e.name}'s salary for {period} is already paid ({paid:,.0f} of {owed:,.0f} Rwf).")
        raise HTTPException(status_code=409, detail=f"Only {left:,.0f} Rwf of {e.name}'s salary is left to pay for {period}.")
    return e


def _get_exp(db: Session, exp_id: str) -> HvExpense:
    try:
        x = db.query(HvExpense).filter(HvExpense.id == _uuid.UUID(exp_id)).first()
    except ValueError:
        x = None
    if not x:
        raise HTTPException(status_code=404, detail="Expense not found")
    return x


def _label(x: HvExpense, e: HvEmployee | None) -> str:
    return e.name if e else (x.description or x.category)


@router.get("/hv-expenses")
def list_expenses(period: Optional[str] = None, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    period = _period(period) if period else date.today().strftime("%Y-%m")
    names = {e.id: e.name for e in db.query(HvEmployee).all()}
    rows = db.query(HvExpense).filter(HvExpense.period == period) \
        .order_by(HvExpense.created_at.desc(), HvExpense.spent_on.desc()).all()  # the newest recorded first
    return {"success": True, "data": [_fmt(x, names) for x in rows]}


@router.get("/hv-expenses/summary")
def summary(period: Optional[str] = None, months: int = 6, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    period = _period(period) if period else date.today().strftime("%Y-%m")
    months = max(1, min(months, 24))
    first = _shift(period, -(months - 1))
    spent: dict = {}    # (period, category) → amount
    for per, cat, amt in db.query(HvExpense.period, HvExpense.category, func.sum(HvExpense.amount)) \
            .filter(HvExpense.period >= first, HvExpense.period <= period) \
            .group_by(HvExpense.period, HvExpense.category):
        spent[(per, cat)] = float(amt)
    income = {per: float(amt) for per, amt in db.query(TaxPayment.period, func.sum(TaxPayment.amount))
              .filter(TaxPayment.period >= first, TaxPayment.period <= period).group_by(TaxPayment.period)}
    # Higoverse's other income (recorded day by day) counts in its month too.
    for per, amt in db.query(HvIncome.period, func.sum(HvIncome.amount)) \
            .filter(HvIncome.period >= first, HvIncome.period <= period).group_by(HvIncome.period):
        income[per] = income.get(per, 0.0) + float(amt)

    history = []
    for i in range(months):
        p = _shift(first, i)
        sal = spent.get((p, "salary"), 0.0)
        total = sum(v for (per, _c), v in spent.items() if per == p)
        history.append({"period": p, "salaries": sal, "other": total - sal, "total": total, "income": income.get(p, 0.0)})

    paid = {eid: float(amt) for eid, amt in db.query(HvExpense.employee_id, func.sum(HvExpense.amount))
            .filter(HvExpense.period == period, HvExpense.category == "salary").group_by(HvExpense.employee_id)}
    staff = []
    for e in db.query(HvEmployee).order_by(HvEmployee.name).all():
        owed, got = _owed(e, period), paid.get(e.id, 0.0)
        if owed or got:
            staff.append({"employee_id": str(e.id), "name": e.name, "owed": owed, "paid": got,
                          "status": "paid" if got >= owed else "partial" if got > 0 else "unpaid"})
    now = history[-1]
    return {"success": True, "data": {
        "period": period,
        "total": now["total"],
        "salaries": now["salaries"],
        "other": now["other"],
        "income": now["income"],
        "net": now["income"] - now["total"],
        "salaries_owed": sum(s["owed"] for s in staff),
        "salaries_left": sum(max(0.0, s["owed"] - s["paid"]) for s in staff),
        "by_category": sorted(([c, v] for (per, c), v in spent.items() if per == period), key=lambda r: -r[1]),
        "staff": staff,
        "history": history,
    }}


@router.post("/hv-expenses", status_code=201)
def record_expense(body: ExpenseIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    period = _period(body.period)
    emp = _check_salary(db, body.employee_id, period, float(body.amount)) if body.category == "salary" else None
    x = HvExpense(period=period, category=body.category, employee_id=emp.id if emp else None,
                  description=body.description, amount=body.amount, spent_on=body.spent_on, method=body.method,
                  reference=body.reference, notes=body.notes, created_by=admin.email)
    db.add(x)
    db.flush()
    _audit(db, admin, "expense.create", "expense", x.id, _label(x, emp), amount=float(x.amount), period=x.period, category=x.category)
    db.commit()
    db.refresh(x)
    return {"success": True, "data": _fmt(x, {emp.id: emp.name} if emp else None)}


@router.patch("/hv-expenses/{exp_id}")
def edit_expense(exp_id: str, body: ExpenseIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    x = _get_exp(db, exp_id)
    period = _period(body.period)
    emp = _check_salary(db, body.employee_id, period, float(body.amount), without=x.id) if body.category == "salary" else None
    keys = ("period", "category", "employee_id", "description", "amount", "spent_on", "method", "reference")
    before = {k: _fmt(x)[k] for k in keys}
    x.period, x.category, x.employee_id = period, body.category, emp.id if emp else None
    x.description, x.amount, x.spent_on = body.description, body.amount, body.spent_on
    x.method, x.reference, x.notes = body.method, body.reference, body.notes
    after = {k: _fmt(x)[k] for k in keys}
    changed = {k: [before[k], after[k]] for k in keys if before[k] != after[k]}
    if changed:
        _audit(db, admin, "expense.edit", "expense", x.id, _label(x, emp), changes=changed)
    db.commit()
    db.refresh(x)
    return {"success": True, "data": _fmt(x, {emp.id: emp.name} if emp else None)}


@router.delete("/hv-expenses/{exp_id}")
def delete_expense(exp_id: str, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    x = _get_exp(db, exp_id)
    emp = db.query(HvEmployee).filter(HvEmployee.id == x.employee_id).first() if x.employee_id else None
    _audit(db, admin, "expense.delete", "expense", x.id, _label(x, emp), amount=float(x.amount), period=x.period, category=x.category)
    db.delete(x)
    db.commit()
    return {"success": True}


class PaySalariesIn(BaseModel):
    period: str
    spent_on: date
    method: Method = None


@router.post("/hv-expenses/pay-salaries")
def pay_salaries(body: PaySalariesIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Records, for every employee who worked that month, what is left of
    their salary for [period] (nothing for those already paid)."""
    period = _period(body.period)
    made, total = 0, 0.0
    for e in db.query(HvEmployee).order_by(HvEmployee.name).with_for_update().all():
        left = round(_owed(e, period) - _salary_paid(db, e.id, period), 2)
        if left <= 0:
            continue
        x = HvExpense(period=period, category="salary", employee_id=e.id, amount=Decimal(str(left)),
                      spent_on=body.spent_on, method=body.method, created_by=admin.email)
        db.add(x)
        db.flush()
        _audit(db, admin, "expense.create", "expense", x.id, e.name, amount=left, period=period, category="salary")
        made, total = made + 1, total + left
    db.commit()
    return {"success": True, "data": {"paid": made, "total": total}}
