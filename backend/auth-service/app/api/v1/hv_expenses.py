"""Higoverse's own spending: its employees' salaries and its other costs
(rent, internet, transport…), seen month by month next to the income from
tax clients. Salaries, employees and the totals are the platform
admin's only. Higoverse's staff also record expenses and list the whole team's,
and correct, delete and attach documents to the ones they recorded (a colleague's
documents are only counted); a salary is never shown to them.
Every change is noted in the admin activity log. Names and salaries live
only in the database.

GET    /hv-employees                       Higoverse's employees
POST   /hv-employees
PATCH  /hv-employees/{id}
DELETE /hv-employees/{id}                  only one never paid (else set when they left)
GET    /hv-expenses?period=YYYY-MM         the month's expenses (staff: without salaries)
GET    /hv-expenses/summary?period=&months=6   the month's totals and the months before
POST   /hv-expenses                        also staff, except salaries
PATCH  /hv-expenses/{id}                   also staff, the ones they recorded
DELETE /hv-expenses/{id}                  also staff, the ones they recorded
POST   /hv-expenses/{id}/files?name=       attaches a Word document (the body is the file)
GET    /hv-expense-files/{id}              downloads it
DELETE /hv-expense-files/{id}
POST   /hv-expenses/pay-salaries           pays what is left of every salary owed for a month

A salary can't be paid more than once for a month: a salary payment is
refused when it would take the employee's month over their salary (or when
they didn't work for Higoverse that month).
"""
import io
import re
import uuid as _uuid
import zipfile
from datetime import date
from decimal import Decimal
from typing import Literal, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.v1.admin import _audit, require_admin, require_platform
from app.api.v1.tax_income import _month_end, _period, _shift
from app.core.company import clean_phone
from app.core.notify import tell_admins, tell_recorder
from app.db.deps import get_db
from app.models.hv_expense import HvEmployee, HvExpense
from app.models.hv_expense_file import HvExpenseFile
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


def _fmt_file(f) -> dict:
    return {"id": str(f.id), "name": f.name, "size": f.size}


def _files(db: Session, exp_ids) -> dict:
    """expense id → its attached documents, without their content."""
    out: dict = {}
    if exp_ids:
        for f in db.query(HvExpenseFile.id, HvExpenseFile.expense_id, HvExpenseFile.name, HvExpenseFile.size) \
                .filter(HvExpenseFile.expense_id.in_(exp_ids)).order_by(HvExpenseFile.created_at):
            out.setdefault(f.expense_id, []).append(_fmt_file(f))
    return out


def _seen_by(row: dict, me: User, people: dict) -> dict:
    """An expense as this person sees it in the list: a colleague's comes
    without its notes and documents, only how many there are."""
    row |= {"mine": row["created_by"] == me.email, "file_count": len(row["files"]),
            "created_by_name": people.get(row["created_by"])}
    if me.role != "admin" and not row["mine"]:
        row |= {"notes": None, "files": []}
    return row


def _fmt(x: HvExpense, names: dict | None = None, files: dict | None = None) -> dict:
    return {
        "id": str(x.id), "period": x.period, "category": x.category,
        "employee_id": str(x.employee_id) if x.employee_id else None,
        "employee_name": (names or {}).get(x.employee_id) if x.employee_id else None,
        "description": x.description, "amount": float(x.amount), "spent_on": x.spent_on.isoformat(),
        "method": x.method, "reference": x.reference, "notes": x.notes,
        "created_by": x.created_by, "created_at": x.created_at.isoformat() if x.created_at else None,
        "files": (files or {}).get(x.id, []),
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


def _may_open(x: HvExpense, me: User) -> bool:
    """The admin: every expense. Staff: what they recorded, never a salary."""
    return me.role == "admin" or (x.created_by == me.email and x.category != "salary")


def _no_salary(body: ExpenseIn, me: User) -> None:
    if me.role != "admin" and body.category == "salary":
        raise HTTPException(status_code=403, detail="Only the admin records salaries.")


def _get_exp(db: Session, exp_id: str, me: User, lock: bool = False) -> HvExpense:
    try:
        q = db.query(HvExpense).filter(HvExpense.id == _uuid.UUID(exp_id))
        x = (q.with_for_update() if lock else q).first()
    except ValueError:
        x = None
    if not x or not _may_open(x, me):   # someone else's: as if it didn't exist
        raise HTTPException(status_code=404, detail="Expense not found")
    return x


def _label(x: HvExpense, e: HvEmployee | None) -> str:
    return e.name if e else (x.description or x.category)


@router.get("/hv-expenses")
def list_expenses(period: Optional[str] = None, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    period = _period(period) if period else date.today().strftime("%Y-%m")
    q = db.query(HvExpense).filter(HvExpense.period == period)
    names = {}
    if me.role == "admin":
        names = {e.id: e.name for e in db.query(HvEmployee).all()}
    else:
        q = q.filter(HvExpense.category != "salary")
    rows = q.order_by(HvExpense.created_at.desc(), HvExpense.spent_on.desc()).all()  # the newest recorded first
    files = _files(db, [x.id for x in rows])
    people = dict(db.query(User.email, User.name).filter(User.email.in_({x.created_by for x in rows if x.created_by})))
    return {"success": True, "data": [_seen_by(_fmt(x, names, files), me, people) for x in rows]}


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
def record_expense(body: ExpenseIn, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    _no_salary(body, me)
    period = _period(body.period)
    emp = _check_salary(db, body.employee_id, period, float(body.amount)) if body.category == "salary" else None
    x = HvExpense(period=period, category=body.category, employee_id=emp.id if emp else None,
                  description=body.description, amount=body.amount, spent_on=body.spent_on, method=body.method,
                  reference=body.reference, notes=body.notes, created_by=me.email)
    db.add(x)
    db.flush()
    _audit(db, me, "expense.create", "expense", x.id, _label(x, emp), amount=float(x.amount), period=x.period, category=x.category)
    if not emp:   # salaries aren't announced
        tell_admins(db, me, "expense_new", x.description)
    db.commit()
    db.refresh(x)
    return {"success": True, "data": _fmt(x, {emp.id: emp.name} if emp else None)}


@router.patch("/hv-expenses/{exp_id}")
def edit_expense(exp_id: str, body: ExpenseIn, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    x = _get_exp(db, exp_id, me)
    _no_salary(body, me)
    period = _period(body.period)
    emp = _check_salary(db, body.employee_id, period, float(body.amount), without=x.id) if body.category == "salary" else None
    keys = ("period", "category", "employee_id", "description", "amount", "spent_on", "method", "reference", "notes")
    before = {k: _fmt(x)[k] for k in keys}
    x.period, x.category, x.employee_id = period, body.category, emp.id if emp else None
    x.description, x.amount, x.spent_on = body.description, body.amount, body.spent_on
    x.method, x.reference, x.notes = body.method, body.reference, body.notes
    after = {k: _fmt(x)[k] for k in keys}
    changed = {k: [before[k], after[k]] for k in keys if before[k] != after[k]}
    if changed:
        _audit(db, me, "expense.edit", "expense", x.id, _label(x, emp), changes=changed)
        if not emp:
            if x.created_by == me.email:
                tell_admins(db, me, "expense_edit", x.description)
            else:
                tell_recorder(db, me, "expense_fixed", x.description, x.created_by)
    db.commit()
    db.refresh(x)
    return {"success": True, "data": _fmt(x, {emp.id: emp.name} if emp else None, _files(db, [x.id]))}


@router.delete("/hv-expenses/{exp_id}")
def delete_expense(exp_id: str, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    x = _get_exp(db, exp_id, me)
    emp = db.query(HvEmployee).filter(HvEmployee.id == x.employee_id).first() if x.employee_id else None
    _audit(db, me, "expense.delete", "expense", x.id, _label(x, emp), amount=float(x.amount), period=x.period, category=x.category)
    if not emp:   # salaries aren't announced
        if x.created_by == me.email:
            tell_admins(db, me, "expense_own_deleted", x.description)
        else:
            tell_recorder(db, me, "expense_deleted", x.description, x.created_by)
    db.delete(x)
    db.commit()
    return {"success": True}


# ── Documents attached to an expense ─────────────────────────────────────────

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
MAX_FILE = 10 * 1024 * 1024
MAX_FILES = 5   # for one expense


async def _upload(request: Request) -> bytes:
    """The request's body, refused as soon as it goes over MAX_FILE."""
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_FILE:
            raise HTTPException(status_code=413, detail="The document is over 10 MB.")
    return bytes(data)


def _docx_name(name: str) -> str:
    """The file's own name, without folders or characters a disk refuses."""
    name = re.sub(r'[\x00-\x1f\x7f<>:"|?*\u202a-\u202e\u2066-\u2069]', "", re.split(r"[\\/]", name)[-1]).strip()
    if not name.lower().endswith(".docx"):
        raise HTTPException(status_code=422, detail="Only Word documents (.docx) can be attached.")
    return (name[:-5].strip()[:200] or "document") + ".docx"


def _check_docx(data: bytes) -> None:
    """A .docx is a zip holding a Word document; only its list of parts is
    read. Whatever was only renamed .docx, or carries macros, is refused."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            parts = z.namelist()
    except (zipfile.BadZipFile, ValueError, NotImplementedError):
        parts = []
    if "[Content_Types].xml" not in parts or not any(re.fullmatch(r"word/document\d*\.xml", p) for p in parts):
        raise HTTPException(status_code=422, detail="This file is not a Word document (.docx).")
    if any(p.lower().endswith("vbaproject.bin") for p in parts):
        raise HTTPException(status_code=422, detail="Word documents with macros can't be attached.")


# The signed-in person is checked before the body is read (parameters in order).
@router.post("/hv-expenses/{exp_id}/files", status_code=201)
def attach_file(exp_id: str, name: str, me: User = Depends(require_platform), data: bytes = Depends(_upload),
                db: Session = Depends(get_db)):
    name = _docx_name(name)
    _check_docx(data)
    x = _get_exp(db, exp_id, me, lock=True)   # locked, so files sent at once can't pass the limit
    if db.query(HvExpenseFile.id).filter(HvExpenseFile.expense_id == x.id).count() >= MAX_FILES:
        raise HTTPException(status_code=409, detail=f"An expense can have {MAX_FILES} documents at most.")
    f = HvExpenseFile(expense_id=x.id, name=name, size=len(data), data=data, created_by=me.email)
    db.add(f)
    db.flush()
    _audit(db, me, "expense.attach", "expense", x.id, name, expense=x.description, size=len(data))
    out = _fmt_file(f)
    db.commit()
    return {"success": True, "data": out}


def _get_file(db: Session, file_id: str, me: User) -> HvExpenseFile:
    try:
        f = db.query(HvExpenseFile).filter(HvExpenseFile.id == _uuid.UUID(file_id)).first()
    except ValueError:
        f = None
    x = db.query(HvExpense).filter(HvExpense.id == f.expense_id).first() if f else None
    if not x or not _may_open(x, me):
        raise HTTPException(status_code=404, detail="Document not found")
    return f


@router.get("/hv-expense-files/{file_id}")
def download_file(file_id: str, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    f = _get_file(db, file_id, me)
    return Response(content=f.data, media_type=DOCX, headers={
        "Content-Disposition": f"attachment; filename=\"document.docx\"; filename*=UTF-8''{quote(f.name, safe='')}",
        "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
    })


@router.delete("/hv-expense-files/{file_id}")
def remove_file(file_id: str, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    f = _get_file(db, file_id, me)
    _audit(db, me, "expense.detach", "expense", f.expense_id, f.name)
    db.delete(f)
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
