"""Tells Higoverse's own people what a colleague did (their bell, see
api/v1/hv_notifications.py).

Who is told follows what they may see: tax clients are everyone's; expenses,
income and payments are told to the admins only; someone whose own expense or
income was corrected is told so. Never an amount or a fee.
"""
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import func

from app.core.permissions import PLATFORM_ROLES
from app.models.hv_notification import HvNotification
from app.models.user import User

logger = logging.getLogger("auth-service")

KINDS = {
    "client_new", "client_edit", "client_done", "client_reopen", "client_deleted",   # everyone
    "tax_marked", "tax_undone",                                      # everyone; text is "tax\nclient (month)"
    "expense_new", "expense_edit", "expense_own_deleted", "income_new", "income_edit", "income_own_deleted", "payment_new",   # admins
    "expense_fixed", "expense_deleted", "income_fixed", "income_deleted", "payment_fixed", "payment_deleted",   # whoever recorded it
    "notice",                                                        # written by a colleague
}
_TOGETHER = timedelta(minutes=30)   # the same person doing the same thing again: one line
_KEEP = timedelta(days=90)


def _tell(db, actor: User, kind: str, text: str | None, people) -> int:
    now = datetime.now(timezone.utc)
    n = 0
    for uid in {p.id for p in people if p.id != actor.id}:
        n += 1
        row = None
        if kind != "notice":
            row = (db.query(HvNotification)
                   .filter(HvNotification.user_id == uid, HvNotification.kind == kind, HvNotification.actor_id == actor.id,
                           HvNotification.read_at.is_(None), HvNotification.at > now - _TOGETHER)
                   .order_by(HvNotification.at.desc()).first())
        if row:
            if row.text != text:   # the same thing changed twice is still one
                row.count += 1
            row.text, row.at = text, now
        else:
            db.add(HvNotification(user_id=uid, kind=kind, actor_id=actor.id, actor_name=actor.name or actor.email, text=text, at=now))
        db.query(HvNotification).filter(HvNotification.user_id == uid, HvNotification.at < now - _KEEP).delete()
    db.flush()
    return n


def colleagues(db):
    return db.query(User).filter(User.role.in_(PLATFORM_ROLES), User.is_active.is_(True))


def _safely(db, fn) -> None:
    """A notification must never make the change itself fail."""
    try:
        with db.begin_nested():
            fn()
    except Exception:
        logger.exception("could not notify")


def tell_everyone(db, actor: User, kind: str, text: str | None) -> None:
    _safely(db, lambda: _tell(db, actor, kind, text, colleagues(db).all()))


def tell_admins(db, actor: User, kind: str, text: str | None) -> None:
    _safely(db, lambda: _tell(db, actor, kind, text, colleagues(db).filter(User.role == "admin").all()))


def tell_recorder(db, actor: User, kind: str, text: str | None, email: str | None) -> None:
    """Whoever recorded something, by the email kept with it."""
    if email:
        _safely(db, lambda: _tell(db, actor, kind, text, colleagues(db).filter(func.lower(User.email) == email.lower()).all()))
