import logging
import uuid as _uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import case, func, text
from sqlalchemy.orm import Session

from app.core.auth_bearer import get_current_user
from app.core.permissions import EDIT_CLIENTS, HV_STAFF, TAX_PAYMENTS, PLATFORM_ROLES, default_permissions
from app.core.security import hash_password
from app.services.auth_service import revoke_all_sessions
from app.services import admin_insights
from app.db.deps import get_db, get_shop_db
from app.models.admin_audit import AdminAudit
from app.models.hv_profile import HvProfile
from app.models.refresh_token import RefreshToken
from app.models.staff_activity import StaffActivity
from app.models.shop import Shop
from app.models.user import User
from app.schemas.shop import AdminCreateShopRequest, AdminShopPatch
from app.core.company import shop_tin
from app.core.taxes import tax_dates_of
from app.schemas.user import AdminCreateStaffRequest, AdminCreateUserRequest

# The roles a company's people can have. "admin" is the platform admin: no
# company, and never given to anyone in one (that would hand them control of
# every company on Higoverse).
SHOP_ROLES = {"owner", "manager", "cashier", "storekeeper", "accountant"}

# Records that make a company more than an empty shell: while it has any,
# it can be turned off but not deleted (its data stays).
_BUSINESS_TABLES = ("products", "sales", "purchases", "expenses", "proformas", "suppliers")

logger = logging.getLogger("auth-service")
router = APIRouter()


def require_admin(current_user=Depends(get_current_user)):
    if current_user.role != "admin" or not current_user.is_active:
        raise HTTPException(status_code=403, detail="Admin access required")
    return current_user


def require_platform(current_user=Depends(get_current_user)):
    """The platform admin or one of Higoverse's own staff. Only for what staff
    may see; everything else in the panel uses require_admin."""
    if current_user.role not in PLATFORM_ROLES or not current_user.is_active:
        raise HTTPException(status_code=403, detail="Admin access required")
    return current_user


def require_client_editor(me: User = Depends(require_platform)):
    """The admin, or an employee the admin allowed to change tax clients."""
    if me.role != "admin" and EDIT_CLIENTS not in (me.permissions or []):
        raise HTTPException(status_code=403, detail="You are not allowed to edit tax clients. Ask the admin.")
    return me


def require_tax_recorder(me: User = Depends(require_platform)):
    """The admin, or an employee the admin allowed to record tax clients' payments."""
    if me.role != "admin" and TAX_PAYMENTS not in (me.permissions or []):
        raise HTTPException(status_code=403, detail="You are not allowed to record tax clients' payments. Ask the admin.")
    return me


def _audit(db: Session, admin: User, action: str, target_type: str, target_id, label: str | None, **detail):
    """Notes what the admin did (committed with the change it describes)."""
    db.add(AdminAudit(
        admin_id=admin.id, admin_email=admin.email, action=action, target_type=target_type,
        target_id=str(target_id) if target_id else None, target_label=(label or "")[:255] or None,
        detail=detail or None,
    ))


def _fmt_shop(s: Shop, owner_email: str | None = None, user_count: int = 0) -> dict:
    return {
        "id":             str(s.id),
        "name":           s.name,
        "email":          s.email,
        "phone":          s.phone,
        "tin":            shop_tin(s),
        "tax_types":      s.tax_types or [],
        "tax_dates":      tax_dates_of(s),
        "address":        s.address,
        "description":    s.description,
        "logo_url":       s.logo_url,
        "layout":         s.layout or "retail",
        "is_active":      s.is_active,
        "email_verified": bool(s.email_verified),
        "owner_email":    owner_email,
        "user_count":     user_count,
        "created_at":     s.created_at.isoformat() if s.created_at else None,
        "updated_at":     s.updated_at.isoformat() if s.updated_at else None,
        "last_seen_at":   s.last_seen_at.isoformat() if s.last_seen_at else None,
    }


def _fmt_user(u: User, shop_name: str | None = None, last_active=None) -> dict:
    return {
        "id":          str(u.id),
        "email":       u.email,
        "name":        u.name,
        "role":        u.role,
        "permissions": u.permissions or default_permissions(u.role),
        "is_active":   u.is_active,
        "shop_id":     str(u.shop_id) if u.shop_id else None,
        "shop_name":   shop_name,
        "created_at":  u.created_at.isoformat() if u.created_at else None,
        "last_active_at": last_active.isoformat() if last_active else None,
    }


def _shop_name(shop_db: Session, shop_id) -> str | None:
    if not shop_id:
        return None
    s = shop_db.query(Shop).filter(Shop.id == shop_id).first()
    return s.name if s else None


def _shop_reply(db: Session, shop: Shop) -> dict:
    users = db.query(User).filter(User.shop_id == shop.id).all()
    owner = next((u for u in users if u.role in ("owner", "admin")), None)
    return _fmt_shop(shop, owner.email if owner else None, len(users))


def _last_active(db: Session) -> dict[str, datetime]:
    """When each user last signed in or renewed their session."""
    rows = (db.query(RefreshToken.user_id, func.max(RefreshToken.created_at))
              .group_by(RefreshToken.user_id).all())
    return {str(uid): at for uid, at in rows if uid and at}


# ── Create a shop + its first Owner staff member ──────────
# The only way a shop comes into existence — there is no self-registration.
@router.post("/shops")
def admin_create_shop(
    payload: AdminCreateShopRequest,
    shop_db: Session = Depends(get_shop_db),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    needs_account = payload.owner_email is not None

    if needs_account:
        if shop_db.query(Shop).filter(Shop.email == payload.owner_email).first():
            raise HTTPException(status_code=400, detail="A shop with this email already exists")
        if db.query(User).filter(User.email == payload.owner_email).first():
            raise HTTPException(status_code=400, detail="A staff account with this email already exists")

    shop_id = _uuid.uuid4()
    now = datetime.now(timezone.utc)

    shop_fields = dict(
        name=payload.shop_name,
        email=payload.owner_email,
        phone=payload.phone,
        tin=payload.tin,
        address=payload.address,
        description=payload.description,
        logo_url=payload.logo_url,
        layout=payload.layout,
        is_active=True,
        email_verified=False,
    )

    # Shop_db is the source of truth; the auth_db copy is a read-only mirror
    # kept in sync so cross-DB queries (e.g. login's shop-active check) work
    # without a cross-database FK.
    shop_db.add(Shop(id=shop_id, created_at=now, **shop_fields))
    db.add(Shop(id=shop_id, created_at=now, **shop_fields))

    if needs_account:
        owner = User(
            name=payload.owner_name,
            email=payload.owner_email,
            password_hash=hash_password(payload.owner_password),
            shop_id=shop_id,
            role="owner",
            permissions=default_permissions("owner"),
            is_active=True,
        )
        db.add(owner)

    _audit(db, admin, "shop.create", "shop", shop_id, payload.shop_name, owner=payload.owner_email, layout=payload.layout)
    shop_db.commit()
    db.commit()

    return {
        "success": True,
        "message": "Shop created",
        "data": {
            "shop_id":     str(shop_id),
            "shop_name":   payload.shop_name,
            "owner_email": payload.owner_email,
        },
    }


# ── System-wide stats ─────────────────────────────────────
@router.get("/stats")
def admin_stats(
    db: Session = Depends(get_db),
    shop_db: Session = Depends(get_shop_db),
    _: User = Depends(require_admin),
):
    total_users = db.query(User).count()
    active_users = db.query(User).filter(User.is_active == True).count()
    total_shops = shop_db.query(Shop).count()
    active_shops = shop_db.query(Shop).filter(Shop.is_active == True).count()

    now = datetime.now(timezone.utc)
    online_threshold = now.timestamp() - 300  # 5 minutes
    online_shops = [
        s for s in shop_db.query(Shop).all()
        if s.last_seen_at and s.last_seen_at.timestamp() > online_threshold
    ]

    return {
        "success": True,
        "data": {
            "total_users":    total_users,
            "active_users":   active_users,
            "inactive_users": total_users - active_users,
            "total_shops":    total_shops,
            "active_shops":   active_shops,
            "inactive_shops": total_shops - active_shops,
            "online_shops":   len(online_shops),
        },
    }


# ── How every company is doing (usage, health, growth) ───
@router.get("/insights")
def admin_insights_view(
    db: Session = Depends(get_db),
    shop_db: Session = Depends(get_shop_db),
    _: User = Depends(require_admin),
):
    shops = shop_db.query(Shop).all()
    users = db.query(User).all()
    seen = _last_active(db)
    # A company's people: the latest any of them was signed in.
    by_shop: dict[str, datetime] = {}
    for u in users:
        at = seen.get(str(u.id))
        if u.shop_id and at:
            k = str(u.shop_id)
            by_shop[k] = max(by_shop.get(k, at), at)
    return {"success": True, "data": admin_insights.build(shops, users, shop_db, by_shop)}


# ── What the admin did ────────────────────────────────────
@router.get("/audit")
def admin_audit_log(
    limit: int = Query(200, ge=1, le=1000),
    target_id: Optional[str] = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    q = db.query(AdminAudit)
    if target_id:
        q = q.filter(AdminAudit.target_id == target_id)
    rows = q.order_by(AdminAudit.at.desc()).limit(limit).all()
    return {"success": True, "data": [{
        "id": str(r.id), "at": r.at.isoformat() if r.at else None, "admin_email": r.admin_email,
        "action": r.action, "target_type": r.target_type, "target_id": r.target_id,
        "target_label": r.target_label, "detail": r.detail or {},
    } for r in rows]}


# ── All shops (admin view, includes inactive + owner info) ──
@router.get("/shops")
def admin_list_shops(
    shop_db: Session = Depends(get_shop_db),
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    shops = shop_db.query(Shop).order_by(Shop.created_at.desc()).all()

    # Build per-shop user map from auth DB
    users = db.query(User).all()
    user_counts: dict[str, int] = {}
    owner_emails: dict[str, str] = {}
    for u in users:
        sid = str(u.shop_id) if u.shop_id else None
        if not sid:
            continue
        user_counts[sid] = user_counts.get(sid, 0) + 1
        if u.role in ("owner", "admin") and sid not in owner_emails:
            owner_emails[sid] = u.email

    return {
        "success": True,
        "data": [
            _fmt_shop(s, owner_emails.get(str(s.id)), user_counts.get(str(s.id), 0))
            for s in shops
        ],
    }


# ── Update shop fields ────────────────────────────────────
@router.patch("/shops/{shop_id}")
def admin_patch_shop(
    shop_id: str,
    body: AdminShopPatch,
    shop_db: Session = Depends(get_shop_db),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    shop = shop_db.query(Shop).filter(Shop.id == shop_id).first()
    if not shop:
        raise HTTPException(status_code=404, detail="Shop not found")

    # Validated (name, phone, TIN, layout); only the fields sent change.
    payload = body.model_dump(exclude_unset=True)
    allowed = set(AdminShopPatch.model_fields)
    changed = sorted(f for f, v in payload.items() if f in allowed and getattr(shop, f, None) != v)
    for field, value in payload.items():
        if field in allowed:
            setattr(shop, field, value)
    shop.updated_at = datetime.now(timezone.utc)
    shop_db.commit()
    shop_db.refresh(shop)

    # Mirror changes in auth_db
    auth_shop = db.query(Shop).filter(Shop.id == shop_id).first()
    if auth_shop:
        for field, value in payload.items():
            if field in allowed:
                setattr(auth_shop, field, value)
        auth_shop.updated_at = shop.updated_at
    if changed:
        _audit(db, admin, "shop.edit", "shop", shop.id, shop.name, fields=changed)
    db.commit()

    return {"success": True, "data": _shop_reply(db, shop)}


# ── Toggle shop active/inactive ───────────────────────────
@router.patch("/shops/{shop_id}/toggle")
def admin_toggle_shop(
    shop_id: str,
    shop_db: Session = Depends(get_shop_db),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    shop = shop_db.query(Shop).filter(Shop.id == shop_id).first()
    if not shop:
        raise HTTPException(status_code=404, detail="Shop not found")

    activating = not shop.is_active
    shop.is_active = activating
    shop.updated_at = datetime.now(timezone.utc)
    shop_db.commit()
    shop_db.refresh(shop)

    # Mirror is_active on auth_db copy so FK-linked queries stay consistent
    auth_shop = db.query(Shop).filter(Shop.id == shop_id).first()
    if auth_shop:
        auth_shop.is_active = activating
        auth_shop.updated_at = shop.updated_at
    _audit(db, admin, "shop.enable" if activating else "shop.disable", "shop", shop.id, shop.name)
    db.commit()

    # Turned off: its people are signed out on every device now (their
    # sessions can't be renewed anyway; this ends them without waiting).
    if not activating:
        for u in db.query(User).filter(User.shop_id == shop.id).all():
            revoke_all_sessions(db, u.id)

    return {"success": True, "data": _shop_reply(db, shop)}


# ── Verify a shop's email (admin) ─────────────────────────
@router.patch("/shops/{shop_id}/verify-email")
def admin_verify_shop_email(
    shop_id: str,
    shop_db: Session = Depends(get_shop_db),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    shop = shop_db.query(Shop).filter(Shop.id == shop_id).first()
    if not shop:
        raise HTTPException(status_code=404, detail="Shop not found")
    if not shop.email:
        raise HTTPException(status_code=400, detail="Shop has no email to verify")

    shop.email_verified = True
    shop.updated_at = datetime.now(timezone.utc)
    shop_db.commit()
    shop_db.refresh(shop)

    auth_shop = db.query(Shop).filter(Shop.id == shop_id).first()
    if auth_shop:
        auth_shop.email_verified = True
        auth_shop.updated_at = shop.updated_at
    _audit(db, admin, "shop.verify_email", "shop", shop.id, shop.name, email=shop.email)
    db.commit()

    return {"success": True, "data": _shop_reply(db, shop)}


def _business_records(shop_db: Session, shop_id: str) -> dict[str, int]:
    """How many records of each kind the company has (only tables that exist)."""
    out = {}
    for t in _BUSINESS_TABLES:
        if shop_db.execute(text(f"SELECT to_regclass('public.{t}')")).scalar() is None:
            continue
        n = shop_db.execute(text(f"SELECT count(*) FROM {t} WHERE shop_id = :sid"), {"sid": str(shop_id)}).scalar()
        if n:
            out[t] = n
    return out


# ── Delete a shop ─────────────────────────────────────────
# Only an empty company (made by mistake, or a test) can be deleted, and only
# once it is turned off. A company with records is turned off instead: its
# data stays, and turning it back on restores everything.
@router.delete("/shops/{shop_id}")
def admin_delete_shop(
    shop_id: str,
    shop_db: Session = Depends(get_shop_db),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    shop = shop_db.query(Shop).filter(Shop.id == shop_id).first()
    if not shop:
        raise HTTPException(status_code=404, detail="Shop not found")
    if shop.is_active:
        raise HTTPException(status_code=409, detail="Turn this company off before deleting it.")
    records = _business_records(shop_db, shop.id)
    if records:
        summary = ", ".join(f"{n} {t}" for t, n in records.items())
        raise HTTPException(status_code=409, detail={
            "message": f"This company has records ({summary}), so it can't be deleted. Keep it turned off instead.",
            "records": records,
        })

    members = db.query(User).filter(User.shop_id == shop_id).all()
    # Sessions first (refresh_tokens.user_id → users.id), then its people.
    for u in members:
        db.query(RefreshToken).filter(RefreshToken.user_id == u.id).delete(synchronize_session=False)
    db.query(User).filter(User.shop_id == shop_id).delete(synchronize_session=False)
    db.flush()

    # Remove shop mirror from auth_db
    auth_shop = db.query(Shop).filter(Shop.id == shop_id).first()
    if auth_shop:
        db.delete(auth_shop)
    _audit(db, admin, "shop.delete", "shop", shop.id, shop.name, users=[u.email for u in members])
    db.commit()

    # Remove shop from shop_db (no FK dependencies there)
    shop_db.delete(shop)
    shop_db.commit()

    return {"success": True, "message": "Shop deleted"}


# ── All users (Higoverse's staff may read the list, not change it) ──
@router.get("/users")
def admin_list_users(
    db: Session = Depends(get_db),
    shop_db: Session = Depends(get_shop_db),
    _: User = Depends(require_platform),
):
    users = db.query(User).order_by(User.created_at.desc()).all()
    shops = {str(s.id): s.name for s in shop_db.query(Shop).all()}
    seen = _last_active(db)
    # Higoverse's own people also show what they set on their profile.
    profiles = {p.user_id: {"phone": p.phone, "job_title": p.job_title, "photo": p.photo} for p in db.query(HvProfile).all()}
    return {
        "success": True,
        "data": [{**_fmt_user(u, shops.get(str(u.shop_id)), seen.get(str(u.id))), **profiles.get(u.id, {})} for u in users],
    }


# ── Register a staff member into an existing shop ─────────
@router.post("/users")
def admin_create_user(
    payload: AdminCreateUserRequest,
    db: Session = Depends(get_db),
    shop_db: Session = Depends(get_shop_db),
    admin: User = Depends(require_admin),
):
    if payload.role not in SHOP_ROLES:
        raise HTTPException(status_code=422, detail=f"Role must be one of: {', '.join(sorted(SHOP_ROLES))}")
    if len(payload.password) < 8:
        raise HTTPException(status_code=422, detail="Password must be at least 8 characters")

    shop = shop_db.query(Shop).filter(Shop.id == payload.shop_id).first()
    if not shop:
        raise HTTPException(status_code=404, detail="Shop not found")

    if db.query(User).filter(func.lower(User.email) == payload.email.lower()).first():
        raise HTTPException(status_code=400, detail="A staff account with this email already exists")

    user = User(
        name=payload.name,
        email=payload.email,
        password_hash=hash_password(payload.password),
        shop_id=shop.id,
        role=payload.role,
        permissions=default_permissions(payload.role),
        is_active=True,
    )
    db.add(user)
    db.flush()
    _audit(db, admin, "user.create", "user", user.id, user.email, role=user.role, shop=shop.name)
    db.commit()
    db.refresh(user)

    return {"success": True, "message": "User created", "data": _fmt_user(user, shop.name)}


# ── Add one of Higoverse's own employees ──────────────────
# As many as needed. Turning off, editing, a new password and deleting are
# the same as for any other user (below).
@router.post("/staff", status_code=201)
def admin_create_staff(
    payload: AdminCreateStaffRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    name = " ".join(payload.name.split())
    if not name:
        raise HTTPException(status_code=422, detail="Name is required")
    if db.query(User).filter(func.lower(User.email) == payload.email.lower()).first():
        raise HTTPException(status_code=400, detail="An account with this email already exists")
    user = User(
        name=name, email=payload.email, password_hash=hash_password(payload.password),
        shop_id=None, role=HV_STAFF, permissions=([EDIT_CLIENTS] if payload.can_edit_clients else []) + ([TAX_PAYMENTS] if payload.can_record_tax_payments else []),
        is_active=True,
    )
    db.add(user)
    db.flush()
    _audit(db, admin, "user.create", "user", user.id, user.email, role=user.role)
    db.commit()
    db.refresh(user)
    logger.warning("security: higoverse staff added user=%s by=%s", user.id, admin.id)
    return {"success": True, "data": _fmt_user(user)}


class AdminUserPatch(BaseModel):
    email: Optional[EmailStr] = None
    name: Optional[str] = Field(None, max_length=255)
    # Higoverse's employees only: may they change tax clients?
    can_edit_clients: Optional[bool] = None
    # … and record what tax clients paid?
    can_record_tax_payments: Optional[bool] = None


# ── Update a user's name or email ─────────────────────────
@router.patch("/users/{user_id}")
def admin_patch_user(
    user_id: str,
    payload: AdminUserPatch,
    db: Session = Depends(get_db),
    shop_db: Session = Depends(get_shop_db),
    admin: User = Depends(require_admin),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    changes = payload.model_dump(exclude_unset=True)
    grants = {"can_edit_clients": EDIT_CLIENTS, "can_record_tax_payments": TAX_PAYMENTS}
    wanted = {k: changes.pop(k) for k in grants if k in changes and changes[k] is not None}
    changes = {k: v for k, v in changes.items() if k not in grants}
    if wanted and user.role != HV_STAFF:
        raise HTTPException(status_code=422, detail="Only Higoverse's employees have this permission")
    if changes.get("email") and changes["email"].lower() != (user.email or "").lower():
        taken = db.query(User).filter(func.lower(User.email) == changes["email"].lower(), User.id != user.id).first()
        if taken:
            raise HTTPException(status_code=400, detail="Another account already uses this email")
    if "name" in changes:
        changes["name"] = (changes["name"] or "").strip() or None
    before = {k: getattr(user, k) for k in changes}
    for field, value in changes.items():
        setattr(user, field, value)
    changed = {k: {"from": before[k], "to": v} for k, v in changes.items() if before[k] != v}
    for key, value in wanted.items():
        perm = grants[key]
        could = perm in (user.permissions or [])
        if value != could:
            user.permissions = [p for p in user.permissions or [] if p != perm] + ([perm] if value else [])
            changed[key] = {"from": could, "to": value}
    if changed:
        _audit(db, admin, "user.edit", "user", user.id, user.email, **changed)
    db.commit()
    db.refresh(user)
    return {"success": True, "data": _fmt_user(user, _shop_name(shop_db, user.shop_id))}


# ── Delete a user ─────────────────────────────────────────
@router.delete("/users/{user_id}")
def admin_delete_user(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if str(user.id) == str(admin.id):
        raise HTTPException(status_code=400, detail="Cannot delete your own account")
    # Their sessions go first (refresh_tokens.user_id → users.id): deleting
    # anyone who had ever signed in used to fail with a server error.
    db.query(RefreshToken).filter(RefreshToken.user_id == user.id).delete(synchronize_session=False)
    _audit(db, admin, "user.delete", "user", user.id, user.email, role=user.role,
           shop_id=str(user.shop_id) if user.shop_id else None)
    db.delete(user)
    db.commit()
    return {"success": True, "message": "User deleted"}


class AdminNewPassword(BaseModel):
    new_password: str = Field(..., min_length=8, max_length=128)


@router.patch("/users/{user_id}/password")
def admin_set_password(
    user_id: str,
    payload: AdminNewPassword,
    db: Session = Depends(get_db),
    current_admin: User = Depends(require_admin),
):
    """Sets a new password for any user (when they can't reset it by email).
    They are signed out everywhere."""
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if str(user.id) == str(current_admin.id):
        raise HTTPException(status_code=400, detail="Use Change password in Settings for your own account.")
    user.password_hash = hash_password(payload.new_password)
    _audit(db, current_admin, "user.password", "user", user.id, user.email)
    db.commit()
    revoke_all_sessions(db, user.id)
    logger.warning("security: password set by admin user=%s by=%s", user.id, current_admin.id)
    return {"success": True, "message": "Password changed."}


# ── Toggle user active/inactive ───────────────────────────
@router.patch("/users/{user_id}/toggle")
def admin_toggle_user(
    user_id: str,
    db: Session = Depends(get_db),
    shop_db: Session = Depends(get_shop_db),
    current_admin: User = Depends(require_admin),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if str(user.id) == str(current_admin.id):
        raise HTTPException(status_code=400, detail="Cannot deactivate your own account")
    user.is_active = not user.is_active
    _audit(db, current_admin, "user.enable" if user.is_active else "user.disable", "user", user.id, user.email)
    db.commit()
    db.refresh(user)
    if not user.is_active:
        revoke_all_sessions(db, user.id)  # signed out on every device
    return {"success": True, "data": _fmt_user(user, _shop_name(shop_db, user.shop_id))}


# ── Update user role ──────────────────────────────────────
@router.patch("/users/{user_id}/role")
def admin_update_user_role(
    user_id: str,
    payload: dict,
    db: Session = Depends(get_db),
    shop_db: Session = Depends(get_shop_db),
    current_admin: User = Depends(require_admin),
):
    new_role = str(payload.get("role", "")).strip()
    if new_role not in SHOP_ROLES:
        raise HTTPException(status_code=422, detail=f"Role must be one of: {', '.join(sorted(SHOP_ROLES))}")
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if str(user.id) == str(current_admin.id):
        raise HTTPException(status_code=400, detail="Cannot change your own role")
    # Company roles are for a company's people; a platform admin isn't one.
    if user.role == "admin" or not user.shop_id:
        raise HTTPException(status_code=400, detail="This account isn't in a company, so it has no company role.")
    old = user.role
    user.role = new_role
    user.permissions = default_permissions(new_role)
    if old != new_role:
        _audit(db, current_admin, "user.role", "user", user.id, user.email, **{"from": old, "to": new_role})
    db.commit()
    db.refresh(user)
    return {"success": True, "data": _fmt_user(user, _shop_name(shop_db, user.shop_id))}


# ── The system log: what everyone did ─────────────────────
# Sign-ins (and failed ones), sign-outs, password changes, pages opened, files
# downloaded or printed and changes saved, for every account on Higoverse
# (recorded by app.api.v1.activity). Read-only; rows are never changed.

_RW = timezone(timedelta(hours=2))   # days are Rwanda's, like the rest of the app


def _day_start(day: str) -> datetime:
    return datetime.fromisoformat(day).replace(tzinfo=_RW)


def _activity_filters(q, db: Session, shop_id, user_id, role, action, day_from, day_to, search):
    if shop_id:
        try:
            q = q.filter(StaffActivity.shop_id == _uuid.UUID(shop_id))
        except ValueError:
            raise HTTPException(status_code=422, detail="Unknown company.")
    if user_id:
        try:
            q = q.filter(StaffActivity.user_id == _uuid.UUID(user_id))
        except ValueError:
            raise HTTPException(status_code=422, detail="Unknown person.")
    if role:
        q = q.filter(StaffActivity.role == role)
    if action == "access":
        q = q.filter(StaffActivity.action.in_(["login", "login_failed", "logout", "password"]))
    elif action:
        q = q.filter(StaffActivity.action == action)
    if day_from:
        q = q.filter(StaffActivity.at >= _day_start(day_from))
    if day_to:
        q = q.filter(StaffActivity.at < _day_start(day_to) + timedelta(days=1))
    if search:
        s = f"%{search.strip().lower()}%"
        ids = [u for (u,) in db.query(User.id).filter(
            func.lower(User.email).like(s) | func.lower(func.coalesce(User.name, "")).like(s)).all()]
        q = q.filter(StaffActivity.user_id.in_(ids or [_uuid.uuid4()]))
    return q


def _people(db: Session, shop_db: Session, user_ids, shop_ids):
    users = {u.id: u for u in db.query(User).filter(User.id.in_(list(user_ids))).all()} if user_ids else {}
    shops = {s.id: s.name for s in shop_db.query(Shop).filter(Shop.id.in_(list(shop_ids))).all()} if shop_ids else {}
    return users, shops


_DAY = r"^\d{4}-\d{2}-\d{2}$"


@router.get("/activity")
def admin_activity(
    shop_id: Optional[str] = None,
    user_id: Optional[str] = None,
    role: Optional[str] = Query(None, max_length=20),
    action: Optional[str] = Query(None, max_length=20),
    day_from: Optional[str] = Query(None, alias="from", pattern=_DAY),
    day_to: Optional[str] = Query(None, alias="to", pattern=_DAY),
    q: Optional[str] = Query(None, max_length=100),
    before: Optional[datetime] = None,
    limit: int = Query(200, ge=1, le=1000),
    db: Session = Depends(get_db),
    shop_db: Session = Depends(get_shop_db),
    _: User = Depends(require_admin),
):
    rows_q = _activity_filters(db.query(StaffActivity), db, shop_id, user_id, role, action, day_from, day_to, q)
    if before:
        rows_q = rows_q.filter(StaffActivity.at < before)
    rows = rows_q.order_by(StaffActivity.at.desc()).limit(limit + 1).all()
    more = len(rows) > limit
    rows = rows[:limit]
    users, shops = _people(db, shop_db, {r.user_id for r in rows}, {r.shop_id for r in rows if r.shop_id})
    return {"success": True, "data": {
        "items": [{
            "id": str(r.id), "at": r.at.isoformat(), "action": r.action, "detail": r.detail or {},
            "ip": r.ip, "device": r.device, "role": r.role,
            "user_id": str(r.user_id),
            "user_email": users[r.user_id].email if r.user_id in users else None,
            "user_name": users[r.user_id].name if r.user_id in users else None,
            "shop_id": str(r.shop_id) if r.shop_id else None,
            "shop_name": shops.get(r.shop_id) if r.shop_id else None,
        } for r in rows],
        "more": more,
    }}


@router.get("/activity/people")
def admin_activity_people(
    shop_id: Optional[str] = None,
    role: Optional[str] = Query(None, max_length=20),
    day_from: Optional[str] = Query(None, alias="from", pattern=_DAY),
    day_to: Optional[str] = Query(None, alias="to", pattern=_DAY),
    q: Optional[str] = Query(None, max_length=100),
    db: Session = Depends(get_db),
    shop_db: Session = Depends(get_shop_db),
    _: User = Depends(require_admin),
):
    """Per person, over the chosen days: how much they did and when last."""
    if not day_from and not day_to:
        day_from = (datetime.now(_RW) - timedelta(days=6)).date().isoformat()
    base = _activity_filters(db.query(StaffActivity), db, shop_id, None, role, None, day_from, day_to, q)
    sub = base.subquery()
    count = lambda a: func.sum(case((sub.c.action == a, 1), else_=0))  # noqa: E731
    rows = (db.query(
        sub.c.user_id, sub.c.shop_id, sub.c.role, func.count().label("events"), func.max(sub.c.at).label("last_at"),
        func.max(case((sub.c.action == "login", sub.c.at))).label("last_login"),
        count("login").label("logins"), count("login_failed").label("failed"),
        count("page").label("pages"), count("download").label("downloads"),
        count("print").label("prints"), count("write").label("changes"), count("denied").label("denied"),
    ).group_by(sub.c.user_id, sub.c.shop_id, sub.c.role).order_by(func.max(sub.c.at).desc()).limit(500).all())
    users, shops = _people(db, shop_db, {r.user_id for r in rows}, {r.shop_id for r in rows if r.shop_id})
    return {"success": True, "data": {
        "from": day_from, "to": day_to,
        "people": [{
            "user_id": str(r.user_id),
            "user_email": users[r.user_id].email if r.user_id in users else None,
            "user_name": users[r.user_id].name if r.user_id in users else None,
            "shop_id": str(r.shop_id) if r.shop_id else None,
            "shop_name": shops.get(r.shop_id) if r.shop_id else None,
            "role": r.role, "events": int(r.events),
            "last_at": r.last_at.isoformat() if r.last_at else None,
            "last_login": r.last_login.isoformat() if r.last_login else None,
            "logins": int(r.logins or 0), "failed": int(r.failed or 0), "pages": int(r.pages or 0),
            "downloads": int(r.downloads or 0), "prints": int(r.prints or 0), "changes": int(r.changes or 0),
            "denied": int(r.denied or 0),
        } for r in rows],
    }}
