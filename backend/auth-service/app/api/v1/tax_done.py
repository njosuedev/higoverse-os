"""Which tax clients are finished for a month, and which remain. Marked by
Higoverse's staff or the admin: one tax at a time, or the whole client (some
taxes aren't due every month, so a client can be finished at once).

GET /tax-done?month=YYYY-MM                       the clients worked on that month
PUT /tax-clients/{id}/done {month, done, tax?}    without tax: the whole client
"""
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.api.v1.admin import _audit, require_platform
from app.api.v1.tax_clients import _get
from app.api.v1.tax_income import _period
from app.core.live import push
from app.core.notify import tell_everyone
from app.db.deps import get_db
from app.models.tax_done import TaxDone
from app.models.user import User

router = APIRouter()


class DoneIn(BaseModel):
    month: str
    done: bool
    tax: Optional[str] = Field(None, max_length=60)


def _fmt(d: TaxDone) -> dict:
    return {"client_id": str(d.client_id), "month": d.month, "taxes": d.taxes or [], "complete": d.complete, "marks": d.marks or {},
            "by": d.by_name, "at": d.at.isoformat() if d.at else None}


@router.get("/tax-done")
def list_done(month: str, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    rows = db.query(TaxDone).filter(TaxDone.month == _period(month)).all()
    return {"success": True, "data": [_fmt(d) for d in rows]}


@router.put("/tax-clients/{client_id}/done")
def set_done(client_id: str, body: DoneIn, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    c = _get(db, client_id)
    month = _period(body.month)
    taxes = c.tax_types or []
    if body.tax is not None and body.tax not in taxes:
        raise HTTPException(status_code=422, detail="This client doesn't have this tax")
    # The row is made if needed, then locked: two people ticking taxes of the
    # same client at once don't undo each other.
    db.execute(insert(TaxDone).values(client_id=c.id, month=month, taxes=[], complete=False, at=datetime.now(timezone.utc))
               .on_conflict_do_nothing())
    d = db.query(TaxDone).filter(TaxDone.client_id == c.id, TaxDone.month == month).with_for_update().populate_existing().one()
    was, before = d.complete, set(d.taxes or [])
    if body.tax is None:
        d.taxes = list(taxes) if body.done else []
        d.complete = body.done
    else:
        now = set(d.taxes or [])
        (now.add if body.done else now.discard)(body.tax)
        d.taxes = [x for x in taxes if x in now]
        # The last tax finishes the client; taking one back reopens it.
        d.complete = all(x in now for x in taxes)
    d.by_id, d.by_name, d.at = me.id, me.name or me.email, datetime.now(timezone.utc)
    # Each finished tax keeps who finished it, also when someone else does the rest.
    old = d.marks or {}
    d.marks = {x: old[x] if x in before and x in old else {"by": d.by_name, "at": d.at.isoformat()}
               for x in d.taxes if x in old or x not in before}
    added, removed = [x for x in d.taxes if x not in before], sorted(before - set(d.taxes))
    label = f"{c.name} ({month})"
    if d.complete != was:
        _audit(db, me, "client.done" if d.complete else "client.reopen", "client", c.id, f"{c.name} ({month})", month=month)
        tell_everyone(db, me, "client_done" if d.complete else "client_reopen", label)
    elif added or removed:
        tell_everyone(db, me, "tax_marked" if added else "tax_undone", f"{(added or removed)[0]}\n{label}")
    db.commit()
    out = _fmt(d)
    # Straight onto the colleagues' screens.
    push(me, "tax.done", {**out, "client": c.name, "added": added, "removed": removed})
    return {"success": True, "data": out}
