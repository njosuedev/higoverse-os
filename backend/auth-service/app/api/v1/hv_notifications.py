"""The bell of Higoverse's own people (admin and staff): what colleagues did
(written by core/notify.py) and the notices they send each other. Each person
reads only their own. Private talk is in Messages (sale-service /chat), which
is end-to-end encrypted; notices are not.

GET  /hv-team                      active colleagues, for Messages and notices
GET  /hv-notifications             my newest 60 and how many are unread
POST /hv-notifications             write a notice to everyone or to some
POST /hv-notifications/read        mark mine read (all, or the ids given)
"""
import uuid as _uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.api.v1.admin import _audit, require_platform
from app.core.notify import _tell, colleagues
from app.db.deps import get_db
from app.models.hv_notification import HvNotification
from app.models.hv_profile import HvProfile
from app.models.user import User

router = APIRouter()


@router.get("/hv-team")
def team(db: Session = Depends(get_db), _: User = Depends(require_platform)):
    profiles = {p.user_id: p for p in db.query(HvProfile).all()}
    out = []
    for u in colleagues(db).order_by(User.name).all():
        p = profiles.get(u.id)
        out.append({"id": str(u.id), "name": u.name or u.email, "role": u.role, "is_active": True,
                    "job_title": p.job_title if p else None, "photo": p.photo if p else None})
    return {"success": True, "data": out}


@router.get("/hv-notifications")
def my_notifications(db: Session = Depends(get_db), me: User = Depends(require_platform)):
    mine = db.query(HvNotification).filter(HvNotification.user_id == me.id)
    rows = mine.order_by(HvNotification.at.desc()).limit(60).all()
    return {"success": True, "data": {
        "unread": mine.filter(HvNotification.read_at.is_(None)).count(),
        "items": [{"id": str(n.id), "kind": n.kind, "by": n.actor_name, "text": n.text, "count": n.count,
                   "at": n.at.isoformat(), "read": n.read_at is not None} for n in rows],
    }}


class NoticeIn(BaseModel):
    text: str = Field(..., max_length=1000)
    to: Optional[list[_uuid.UUID]] = Field(None, max_length=200)   # left out: everyone

    @field_validator("text")
    @classmethod
    def _text(cls, v):
        v = v.strip()
        if not v:
            raise ValueError("Write the notice first")
        return v


@router.post("/hv-notifications", status_code=201)
def send_notice(body: NoticeIn, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    people = colleagues(db)
    if body.to is not None:
        people = people.filter(User.id.in_(body.to))
    n = _tell(db, me, "notice", body.text, people.all())
    if not n:
        raise HTTPException(status_code=422, detail="There is no one to send this to")
    _audit(db, me, "notice.send", "notice", None, body.text, people=n)
    db.commit()
    return {"success": True, "data": {"sent": n}}


class ReadIn(BaseModel):
    ids: Optional[list[_uuid.UUID]] = Field(None, max_length=200)   # left out: all


@router.post("/hv-notifications/read")
def mark_read(body: ReadIn, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    q = db.query(HvNotification).filter(HvNotification.user_id == me.id, HvNotification.read_at.is_(None))
    if body.ids is not None:
        q = q.filter(HvNotification.id.in_(body.ids))
    n = q.update({HvNotification.read_at: datetime.now(timezone.utc)}, synchronize_session=False)
    db.commit()
    return {"success": True, "data": {"read": n}}
