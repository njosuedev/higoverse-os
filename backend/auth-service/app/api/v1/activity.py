"""Everyone's activity on Higoverse (the system log).

What is recorded, for every account: sign-in, failed sign-in, sign-out and
password changes (here); every change made, change refused and export, by
every service whatever the app used (app/core/activity_log.py, a middleware
in each service); and from the web app the pages opened and documents
downloaded or printed (sent by the browser of a company's people).

Who reads it: the platform admin reads everyone's (GET /api/v1/admin/activity);
a business's owner and admins read only their accountant's.

POST /api/v1/activity                  the signed-in person's own events
GET  /api/v1/activity?user_id=…        one employee's activity, newest first (owner/admin of that business; accountant only)
"""
import logging
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth_bearer import get_current_user
from app.core.throttle import client_ip
from app.db.deps import get_db
from app.models.staff_activity import StaffActivity
from app.models.user import User

logger = logging.getLogger("auth-service")
router = APIRouter()

# Whose activity a business's owner and admins may read (the platform admin
# reads everyone's).
TRACKED_ROLES = {"accountant"}
VIEWERS = {"owner", "admin"}
# Sent by the browser; login/logout/password are only ever recorded here.
# Changes ("write") are recorded by the services themselves, never taken from a browser.
CLIENT_ACTIONS = {"page", "download", "print"}
SERVER_ACTIONS = {"login", "login_failed", "logout", "password"}
_DETAIL_KEYS = {"path", "file", "title", "method", "what"}


def tracked(user) -> bool:
    """Everyone with an account is recorded."""
    return bool(user and getattr(user, "id", None) and getattr(user, "role", None))


def _browser_tracked(user) -> bool:
    """The pages, files and changes of a company's people (not the platform
    admin's browsing: what the admin changes is in admin_audit)."""
    return bool(tracked(user) and getattr(user, "shop_id", None))


def record(db: Session, user, action: str, request: Request | None = None, **detail) -> None:
    """Adds one event for a tracked employee. Never fails the request it is part of."""
    if not tracked(user):
        return
    try:
        ip = client_ip(request)[:64] if request else None
        device = ((request.headers.get("user-agent") or "")[:160] or None) if request else None
        db.add(StaffActivity(
            shop_id=user.shop_id, user_id=user.id, role=user.role, action=action,
            detail=detail or None, ip=ip, device=device,
        ))
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("activity: could not record %s", action)


class Event(BaseModel):
    action: str = Field(..., max_length=20)
    at: datetime | None = None
    detail: dict | None = None


class Events(BaseModel):
    events: list[Event] = Field(default_factory=list, max_length=50)


def _clean(detail: dict | None) -> dict | None:
    if not detail:
        return None
    out = {k: str(v)[:200] for k, v in detail.items() if k in _DETAIL_KEYS and v is not None}
    return out or None


@router.post("/activity")
def add_activity(payload: Events, request: Request, db: Session = Depends(get_db), me: User = Depends(get_current_user)):
    if not _browser_tracked(me):
        return {"success": True, "saved": 0}
    now = datetime.now(timezone.utc)
    ip = client_ip(request)[:64]
    device = (request.headers.get("user-agent") or "")[:160] or None
    saved = 0
    for e in payload.events:
        if e.action not in CLIENT_ACTIONS:
            continue
        # The browser's own time (events are sent in batches), but never in
        # the future nor more than a day old.
        at = e.at if e.at and e.at.tzinfo else now
        if at > now or at < now - timedelta(days=1):
            at = now
        db.add(StaffActivity(shop_id=me.shop_id, user_id=me.id, role=me.role, action=e.action,
                             at=at, detail=_clean(e.detail), ip=ip, device=device))
        saved += 1
    db.commit()
    return {"success": True, "saved": saved}


@router.get("/activity")
def list_activity(
    user_id: str,
    before: datetime | None = None,
    day_from: str | None = Query(None, alias="from", pattern=r"^\d{4}-\d{2}-\d{2}$"),
    day_to: str | None = Query(None, alias="to", pattern=r"^\d{4}-\d{2}-\d{2}$"),
    action: str | None = Query(None, max_length=20),
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db),
    me: User = Depends(get_current_user),
):
    if me.role not in VIEWERS or not me.shop_id:
        raise HTTPException(status_code=403, detail="Only the business owner can see the team's activity.")
    try:
        uid = uuid.UUID(user_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Employee not found.")
    person = db.query(User).filter(User.id == uid, User.shop_id == me.shop_id).first()
    if not person:
        raise HTTPException(status_code=404, detail="Employee not found.")
    if person.role not in TRACKED_ROLES:
        # Everyone is recorded, but a business sees only its accountant's.
        return {"success": True, "data": {"tracked": False, "items": [], "more": False}}

    q = db.query(StaffActivity).filter(StaffActivity.shop_id == me.shop_id, StaffActivity.user_id == uid)
    # Days are Rwanda's (UTC+2), like the rest of the app.
    tz = timezone(timedelta(hours=2))
    if day_from:
        q = q.filter(StaffActivity.at >= datetime.fromisoformat(day_from).replace(tzinfo=tz))
    if day_to:
        q = q.filter(StaffActivity.at < datetime.fromisoformat(day_to).replace(tzinfo=tz) + timedelta(days=1))
    if before:
        q = q.filter(StaffActivity.at < before)
    if action:
        q = q.filter(StaffActivity.action == action)
    rows = q.order_by(StaffActivity.at.desc()).limit(limit + 1).all()
    more = len(rows) > limit
    rows = rows[:limit]
    return {
        "success": True,
        "data": {
            "tracked": person.role in TRACKED_ROLES,
            "items": [{
                "id": str(r.id), "at": r.at.isoformat(), "action": r.action, "detail": r.detail or {},
                "ip": r.ip, "device": r.device,
            } for r in rows],
            "more": more,
        },
    }
