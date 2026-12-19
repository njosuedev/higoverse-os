import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.permissions import PLATFORM_ROLES, default_permissions
from app.core.security import hash_password, verify_password, create_access_token
from app.models.refresh_token import RefreshToken
from app.models.shop import Shop
from app.models.user import User


def _hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def _issue_tokens(db: Session, user: User, layout: str = "retail", rotated: RefreshToken | None = None) -> dict:
    """Build the access token + a freshly-minted, DB-backed refresh token for
    a staff user. Shared by login and /auth/refresh so both return the exact
    same claim set. `layout` is the shop's business layout — services use it
    (with `role`) to keep car companies' financials from their staff.
    `rotated` is the refresh token being exchanged; it is linked to its
    successor rather than deleted (see refresh_tokens)."""
    permissions = user.permissions or default_permissions(user.role)

    access_token = create_access_token({
        "sub":         str(user.id),
        "staff_id":    str(user.id),
        "shop_id":     str(user.shop_id) if user.shop_id else None,
        "email":       user.email,
        "role":        user.role,
        "name":        user.name,
        "permissions": permissions,
        "layout":      layout,
    })

    raw_refresh = secrets.token_urlsafe(48)
    successor = RefreshToken(
        id=uuid.uuid4(),
        user_id=user.id,
        token=_hash_token(raw_refresh),
        expires_at=datetime.now(timezone.utc) + timedelta(days=max(_MIN_SESSION_DAYS, settings.REFRESH_TOKEN_EXPIRE_DAYS)),
    )
    db.add(successor)
    if rotated is not None:
        rotated.replaced_by = successor.id
    db.commit()

    return {
        "access_token": access_token,
        "refresh_token": raw_refresh,
        "token_type": "bearer",
        "user": {
            "id":          str(user.id),
            "email":       user.email,
            "shop_id":     str(user.shop_id) if user.shop_id else None,
            "role":        user.role,
            "name":        user.name,
            "permissions": permissions,
        },
    }


# ----------------------------
# LOGIN (Shop Authentication)
# ----------------------------
def login_user(db: Session, shop_db: Session, email: str, password: str) -> dict:
    user = db.query(User).filter(User.email == email).first()

    if not user or not verify_password(password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    if not user.is_active:
        raise HTTPException(status_code=403, detail="This account is inactive. Contact your shop owner or platform administrator.")

    # Higoverse's own people have no shop and skip the shop-active gate.
    if user.role not in PLATFORM_ROLES:
        shop = shop_db.query(Shop).filter(Shop.id == user.shop_id).first() if user.shop_id else None
        if not shop or not shop.is_active:
            raise HTTPException(status_code=403, detail="This shop is not active. Contact your platform administrator.")
        return _issue_tokens(db, user, shop.layout or "retail")

    # They may have the second step on: then a code is needed
    # before any token is issued (app/api/v1/mfa.py).
    from app.api.v1.mfa import required_for
    from app.core.mfa import make_ticket
    if required_for(db, user):
        return {"mfa_required": True, "mfa_ticket": make_ticket(str(user.id))}
    return _issue_tokens(db, user)


# ----------------------------
# REFRESH — rotate a valid refresh token for a new access token
# ----------------------------
# Sliding session length: at least a year, whatever an older .env says (the
# server's still sets 30). Each renewal starts a new period.
_MIN_SESSION_DAYS = 365

# Two renewals with the same token this close together are one device racing
# itself: both replies stay valid.
_RACE_GRACE = timedelta(minutes=5)


def refresh_tokens(db: Session, shop_db: Session, raw_refresh_token: str) -> dict:
    token_hash = _hash_token(raw_refresh_token)
    record = db.query(RefreshToken).filter(RefreshToken.token == token_hash).first()

    now = datetime.now(timezone.utc)
    if not record or record.expires_at.replace(tzinfo=timezone.utc) < now:
        raise HTTPException(status_code=401, detail="Invalid or expired refresh token")

    user = db.query(User).filter(User.id == record.user_id).first()
    if not user or not user.is_active:
        db.delete(record)
        db.commit()
        raise HTTPException(status_code=401, detail="Invalid refresh token")

    if user.role not in PLATFORM_ROLES:
        shop = shop_db.query(Shop).filter(Shop.id == user.shop_id).first() if user.shop_id else None
        if not shop or not shop.is_active:
            db.delete(record)
            db.commit()
            raise HTTPException(status_code=403, detail="This shop is not active. Contact your platform administrator.")

    # Rotate, tolerating a lost reply (what auth providers call a reuse
    # interval / grace period). A token is kept, linked to its successor,
    # until that successor is presented here — only then is it certain the
    # device received the new token. Deleting it straight away signed people
    # out whenever a refresh reply was lost on a slow or dropped connection.
    if record.replaced_by is not None:
        # The device is still on this token: its successor never arrived, or
        # two renewals ran at once (two windows, a retry) and the device may
        # keep either reply. Drop the unused successor only once it's clearly
        # stale: deleting a fresh one signed out whoever had just stored it.
        db.query(RefreshToken).filter(
            RefreshToken.id == record.replaced_by,
            RefreshToken.created_at < now - _RACE_GRACE,
        ).delete()
    else:
        # The device holds the newest token: the one before it can go.
        db.query(RefreshToken).filter(RefreshToken.replaced_by == record.id).delete()

    layout = (shop.layout or "retail") if user.role not in PLATFORM_ROLES else "retail"
    return _issue_tokens(db, user, layout, rotated=record)


# ----------------------------
# SIGN OUT EVERYWHERE — after a password change or reset
# ----------------------------
def revoke_all_sessions(db: Session, user_id) -> None:
    """Deletes every refresh token of this user, so no device (or anyone who
    copied a session) can get a new access token. Access tokens already
    issued still work until they expire (ACCESS_TOKEN_EXPIRE_MINUTES)."""
    db.query(RefreshToken).filter(RefreshToken.user_id == user_id).delete()
    db.commit()


def issue_tokens(db: Session, shop_db: Session, user: User) -> dict:
    """A new session for [user] (as at sign-in)."""
    if user.role in PLATFORM_ROLES:
        return _issue_tokens(db, user)
    shop = shop_db.query(Shop).filter(Shop.id == user.shop_id).first() if user.shop_id else None
    return _issue_tokens(db, user, (shop.layout or "retail") if shop else "retail")


# ----------------------------
# LOGOUT — revoke a refresh token
# ----------------------------
def logout_user(db: Session, raw_refresh_token: str):
    """Ends this device's session; returns whose it was (or None)."""
    token_hash = _hash_token(raw_refresh_token)
    record = db.query(RefreshToken).filter(RefreshToken.token == token_hash).first()
    owner = record.user_id if record else None
    if record:
        # The whole chain on this device: its predecessor and unused successor too.
        db.query(RefreshToken).filter(RefreshToken.replaced_by == record.id).delete()
        if record.replaced_by is not None:
            db.query(RefreshToken).filter(RefreshToken.id == record.replaced_by).delete()
        db.delete(record)
    db.commit()
    return owner
