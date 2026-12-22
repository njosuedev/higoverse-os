"""How Higoverse grows day by day, for the home page of its staff: the income
and the expenses the whole team recorded. Salaries and tax clients' payments
(which would tell the agreed fees) are never in these figures.

GET /hv-growth?days=30     each day, and this month against the last one
"""
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.v1.admin import require_platform
from app.db.deps import get_db
from app.models.hv_expense import HvExpense
from app.models.hv_income import HvIncome
from app.models.user import User

router = APIRouter()

_RW = timezone(timedelta(hours=2))   # days are Rwanda's


def _by_day(db: Session, first: date, last: date) -> tuple[dict, dict]:
    income = db.query(HvIncome.received_on, func.sum(HvIncome.amount)) \
        .filter(HvIncome.received_on.between(first, last)).group_by(HvIncome.received_on)
    spent = db.query(HvExpense.spent_on, func.sum(HvExpense.amount)) \
        .filter(HvExpense.spent_on.between(first, last), HvExpense.category != "salary").group_by(HvExpense.spent_on)
    return {d: float(a) for d, a in income}, {d: float(a) for d, a in spent}


@router.get("/hv-growth")
def growth(days: int = Query(30, ge=7, le=90), db: Session = Depends(get_db), _: User = Depends(require_platform)):
    today = datetime.now(_RW).date()
    first = today - timedelta(days=days - 1)
    month = today.replace(day=1)
    last_end = month - timedelta(days=1)
    before = last_end.replace(day=1)
    same_day = last_end.replace(day=min(today.day, last_end.day))   # last month, as far as this one is
    income, spent = _by_day(db, min(first, before), today)

    def total(a: date, b: date) -> dict:
        return {"income": sum(v for d, v in income.items() if a <= d <= b), "expenses": sum(v for d, v in spent.items() if a <= d <= b)}

    each = (first + timedelta(days=i) for i in range(days))
    return {"success": True, "data": {
        "days": [{"day": d.isoformat(), "income": income.get(d, 0.0), "expenses": spent.get(d, 0.0)} for d in each],
        "month": total(month, today), "previous": total(before, same_day),
    }}
