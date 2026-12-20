from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.core.auth_bearer import get_current_user, get_current_user_optional
from app.db.deps import get_shop_db
from app.models.shop import Shop
from app.schemas.shop import ShopUpdate
from app.core.company import shop_tin
from app.core.taxes import tax_dates_of

router = APIRouter()

# Who may change the business's own details (name, phone, TIN, address, logo).
# Same rule in shop-service and settings-service, and in both apps.
SHOP_EDITORS = {"owner", "admin", "manager"}


def _fmt(s: Shop) -> dict:
    return {
        "id":           str(s.id),
        "name":         s.name,
        "email":        s.email,
        "phone":        s.phone,
        "tin":          shop_tin(s),
        "tax_types":    s.tax_types or [],
        "tax_dates":    tax_dates_of(s),
        "address":      s.address,
        "description":  s.description,
        "logo_url":     s.logo_url,
        "layout":       s.layout or "retail",
        "is_active":    s.is_active,
        "created_at":   s.created_at.isoformat() if s.created_at else None,
        "updated_at":   s.updated_at.isoformat() if s.updated_at else None,
        "last_seen_at": s.last_seen_at.isoformat() if s.last_seen_at else None,
    }


def _fmt_public(s: Shop) -> dict:
    """What anyone may see of a company (the public catalogue page shows its
    name, phone, address and logo). No email, TIN, owner or review status."""
    return {
        "id":        str(s.id),
        "name":      s.name,
        "phone":     s.phone,
        "address":   s.address,
        "logo_url":  s.logo_url,
        "layout":    s.layout or "retail",
        "is_active": s.is_active,
    }


def _fmt_list(s: Shop) -> dict:
    """Lean projection for the public directory listing — drops `description`
    (an unbounded text field, also used to store an encoded product catalog),
    the heaviest field per row when returning many shops at once."""
    return {
        "id":           str(s.id),
        "name":         s.name,
        "phone":        s.phone,
        "address":      s.address,
        "logo_url":     s.logo_url,
        "is_active":    s.is_active,
        "created_at":   s.created_at.isoformat() if s.created_at else None,
        "last_seen_at": s.last_seen_at.isoformat() if s.last_seen_at else None,
    }


# ── Current user identity ─────────────────────────────────
@router.get("/me")
def get_me(current_user=Depends(get_current_user)):
    return {
        "id":      str(current_user.id),
        "name":    current_user.name,
        "email":   current_user.email,
        "shop_id": str(current_user.shop_id) if current_user.shop_id else None,
        "role":    current_user.role,
    }


# ── My shop profile ───────────────────────────────────────
@router.get("/shop")
def get_my_shop(
    db: Session = Depends(get_shop_db),
    current_user=Depends(get_current_user),
):
    shop = db.query(Shop).filter(Shop.id == current_user.shop_id).first()
    if not shop:
        raise HTTPException(status_code=404, detail="Shop not found")
    return {"success": True, "data": _fmt(shop)}


@router.put("/shop")
def update_my_shop(
    payload: ShopUpdate,
    db: Session = Depends(get_shop_db),
    current_user=Depends(get_current_user),
):
    if current_user.role not in SHOP_EDITORS:
        raise HTTPException(status_code=403, detail="Only the owner or a manager can change the business details.")
    shop = db.query(Shop).filter(Shop.id == current_user.shop_id).first()
    if not shop:
        raise HTTPException(status_code=404, detail="Shop not found")

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(shop, field, value)

    shop.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(shop)
    return {"success": True, "message": "Shop updated", "data": _fmt(shop)}


# ── Heartbeat — keeps last_seen_at fresh while user is logged in ──
@router.patch("/shop/heartbeat")
def shop_heartbeat(
    db: Session = Depends(get_shop_db),
    current_user=Depends(get_current_user),
):
    shop = db.query(Shop).filter(Shop.id == current_user.shop_id).first()
    if shop:
        shop.last_seen_at = datetime.now(timezone.utc)
        db.commit()
    return {"success": True}


# ── All shops (directory) — signed-in users only ──────────
@router.get("/shops")
def list_shops(
    response: Response,
    db: Session = Depends(get_shop_db),
    current_user=Depends(get_current_user),
    page: int = 1,
    limit: int = Query(200, ge=1, le=500),
):
    response.headers["Cache-Control"] = "private, max-age=60"

    offset = (page - 1) * limit
    query = db.query(Shop).filter(Shop.is_active == True)  # noqa: E712
    total = query.count()
    shops = query.order_by(Shop.created_at.desc()).offset(offset).limit(limit).all()

    return {
        "success": True,
        "data": [_fmt_list(s) for s in shops],
        "total": total,
        "page": page,
        "limit": limit,
    }


# ── Single shop by id — public fields for anyone, all for the company itself ──
@router.get("/shops/{shop_id}")
def get_shop_by_id(
    shop_id: str,
    response: Response,
    db: Session = Depends(get_shop_db),
    current_user=Depends(get_current_user_optional),
):
    shop = db.query(Shop).filter(Shop.id == shop_id, Shop.is_active == True).first()  # noqa: E712
    if not shop:
        raise HTTPException(status_code=404, detail="Shop not found")

    own = current_user is not None and (current_user.role == "admin" or str(current_user.shop_id) == str(shop.id))
    # The full profile must never sit in a shared cache (Cloudflare) where
    # an anonymous visitor would get it.
    response.headers["Vary"] = "Authorization"
    if own:
        response.headers["Cache-Control"] = "private, no-store"
        return {"success": True, "data": _fmt(shop)}
    response.headers["Cache-Control"] = "public, s-maxage=60, stale-while-revalidate=300"
    return {"success": True, "data": _fmt_public(shop)}