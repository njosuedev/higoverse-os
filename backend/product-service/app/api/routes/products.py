import base64
import io
import json
from collections import OrderedDict
from fastapi import APIRouter, Depends, HTTPException, Header
from starlette.exceptions import HTTPException as StarletteHTTPException
from sqlalchemy import case, func, literal, or_
from sqlalchemy.orm import Session, defer

from app.db.database import get_db
from app.models.product import Product
from app.schemas.product import AssignCars, ProductCreate, ProductUpdate
from app.core.security import get_current_user, hides_financials
from app.core.supplier_client import validate_supplier
from app.core.car_names import check_car_name
from app.core.events import emit

router = APIRouter(prefix="/products", tags=["Products"])


# Money fields a car company's staff must not see (see hides_financials).
_FINANCIAL_KEYS = {"cost_price", "profit_status", "profit_money", "profit_percent",
                   "stock_value", "cost_value", "potential_profit"}


def _scrub(user: dict, value):
    """Blank out financial fields for users who may not see them."""
    if not hides_financials(user):
        return value
    if isinstance(value, dict):
        return {k: (None if k in _FINANCIAL_KEYS else _scrub(user, v)) for k, v in value.items()}
    if isinstance(value, list):
        return [_scrub(user, v) for v in value]
    return value


# -----------------------------
# HELPERS
# -----------------------------
def _car_state(attributes) -> dict:
    """The parts of a car's details that live apps alert on."""
    try:
        a = json.loads(attributes) if isinstance(attributes, str) and attributes else {}
    except ValueError:
        a = {}
    if not isinstance(a, dict):
        a = {}
    try:
        fines = int(a.get("penalty_count") or 0)
    except (TypeError, ValueError):
        fines = 0
    return {"penalty_count": fines, "sale_status": a.get("sale_status") or None}


def _live(product, **extra) -> dict:
    """A product as live apps receive it — no photos (too big for an event)."""
    attrs = product.attributes if isinstance(product.attributes, str) and len(product.attributes) < 2000 else None
    return {
        "id": product.id,
        "name": product.name,
        "quantity": product.quantity,
        "selling_price": float(product.selling_price) if product.selling_price is not None else None,
        "cost_price": float(product.cost_price) if product.cost_price is not None else None,
        "category": product.category,
        "barcode": product.barcode,
        "attributes": attrs,
        **extra,
    }

def get_product_or_404(db: Session, product_id: str, shop_id: str):
    product = (
        db.query(Product)
        .filter(
            Product.id == product_id,
            Product.shop_id == shop_id
        )
        .first()
    )

    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    return product


# Car companies keep a vehicle's sale status and traffic-penalty record in the
# `attributes` JSON text (written by the web app). These match it without
# parsing JSON in SQL, so one malformed row can never break the query.
_PENDING_RE = r'"sale_status"\s*:\s*"pending"'
_PENALTY_RE = r'"penalty_count"\s*:\s*"?[1-9]'


def _attr_matches(pattern: str):
    return func.coalesce(Product.attributes, "").op("~")(pattern)


def _fined_car():
    """Fines are tracked only while the company owns the car: once it's sold
    (none left in stock) the buyer answers for its fines."""
    return (Product.quantity > 0) & _attr_matches(_PENALTY_RE)


def _attr_filled(key: str):
    """The attribute is present with a non-empty value (string or number)."""
    return _attr_matches(r'"%s"\s*:\s*"?[^"\s,}]' % key)


# Details every car in stock should have, so staff can find, show and
# transfer it. A pending car also needs the buyer's phone and ID.
_CAR_DETAILS = ("plate_no", "chassis_no", "year", "color", "car_type")


def _incomplete_car():
    pending = _attr_matches(_PENDING_RE)
    return (Product.quantity > 0) & or_(
        *[~_attr_filled(k) for k in _CAR_DETAILS],
        func.coalesce(Product.thumbnail, "") == "",
        pending & ~(_attr_filled("buyer_phone") & _attr_filled("buyer_id_no")),
    )


def _unassigned_car():
    """Stocked in by count and still waiting for its chassis or plate number."""
    return (Product.quantity > 0) & or_(~_attr_filled("chassis_no"), ~_attr_filled("plate_no"))


def _parse_attrs(attributes) -> dict:
    try:
        a = json.loads(attributes) if isinstance(attributes, str) and attributes else {}
    except ValueError:
        a = {}
    return a if isinstance(a, dict) else {}


def _car_key(value) -> str:
    """Plate/chassis as compared: "rac 123 a" and "RAC123A" are the same car."""
    return "".join(str(value or "").split()).upper()


# Every car is one physical vehicle: no two products in a shop may share a
# plate or chassis number (sold cars included, so a car is never re-added).
_UNIQUE_CAR_IDS = (("chassis_no", "chassis number"), ("plate_no", "plate number"))


def _ensure_unique_car(db: Session, shop_id: str, attributes, exclude_id: str | None = None, previous=None):
    new = _parse_attrs(attributes)
    old = _parse_attrs(previous)
    wanted = {
        k: _car_key(new.get(k)) for k, _ in _UNIQUE_CAR_IDS
        # Only check values that changed, so an old duplicate never blocks
        # unrelated edits (status, fines) to that car.
        if _car_key(new.get(k)) and _car_key(new.get(k)) != _car_key(old.get(k))
    }
    if not wanted:
        return
    query = (
        db.query(Product.id, Product.name, Product.attributes)
        .filter(Product.shop_id == shop_id, Product.attributes.isnot(None))
        .filter(or_(*[Product.attributes.ilike(f'%"{k}"%') for k in wanted]))
    )
    if exclude_id:
        query = query.filter(Product.id != exclude_id)
    for other_id, other_name, other_attrs in query.all():
        a = _parse_attrs(other_attrs)
        for k, label in _UNIQUE_CAR_IDS:
            if k in wanted and _car_key(a.get(k)) == wanted[k]:
                raise HTTPException(
                    status_code=409,
                    detail={"field": k, "product_id": other_id, "product_name": other_name,
                            "message": f'Another vehicle ("{other_name}") already has this {label}.'},
                )


def _is_car(user: dict) -> bool:
    return user.get("layout") == "car"


# Product photos are for car companies only for now. Other businesses' saved
# photos stay in the database, untouched: they aren't sent out and new ones
# aren't stored. Set this to True to bring them back (also productPhotos in
# apps/web/lib/business-layout.ts and showsPhotos in the phone app's session).
SHOP_PHOTOS = False
_PHOTO_FIELDS = ("images", "thumbnail")


def _photos_on(user: dict) -> bool:
    return SHOP_PHOTOS or _is_car(user)


def _require_car_ids(attributes):
    """A car company adds each vehicle on its own, with its chassis and plate."""
    a = _parse_attrs(attributes)
    for k, label in _UNIQUE_CAR_IDS:
        if not _car_key(a.get(k)):
            raise HTTPException(status_code=400, detail={
                "field": k, "message": f"Enter the vehicle's {label}.",
            })


def _keep_car_ids(attributes, previous):
    """A chassis or plate number, once given, can be changed but not erased."""
    new, old = _parse_attrs(attributes), _parse_attrs(previous)
    for k, label in _UNIQUE_CAR_IDS:
        if _car_key(old.get(k)) and not _car_key(new.get(k)):
            raise HTTPException(status_code=400, detail={
                "field": k, "message": f"A vehicle's {label} can't be removed.",
            })


_ONE_CAR = "Each vehicle is one car: its quantity can only be 1 (in stock) or 0 (sold)."


def calculate_profit(cost_price: float, selling_price: float):
    if cost_price == 0:
        return 0, 0

    profit = selling_price - cost_price
    percent = (profit / cost_price) * 100

    return profit, round(percent, 2)


# -----------------------------
# SUMMARY (for report-service)
# -----------------------------
@router.get("/summary")
def get_summary(
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    threshold: int = 10,  # the shop's Settings → low stock threshold
):
    if not user["shop_id"]:
        return _scrub(user, {
            "success": True,
            "data": {
                "stock_value": 0.0, "cost_value": 0.0, "potential_profit": 0.0,
                "total_products": 0, "total_quantity": 0, "out_of_stock": 0, "low_stock": 0,
                "pending": 0, "with_penalties": 0, "incomplete": 0, "unassigned": 0,
            },
        })

    row = db.query(Product).filter(Product.shop_id == user["shop_id"]).with_entities(
        func.coalesce(func.sum(Product.selling_price * Product.quantity), 0).label("stock_value"),
        func.coalesce(func.sum(Product.cost_price * Product.quantity), 0).label("cost_value"),
        func.coalesce(func.sum((Product.selling_price - Product.cost_price) * Product.quantity), 0).label("potential_profit"),
        func.count(Product.id).label("total_products"),
        func.coalesce(func.sum(Product.quantity), 0).label("total_quantity"),
        func.sum(case((Product.quantity == 0, 1), else_=0)).label("out_of_stock"),
        func.sum(case(((Product.quantity > 0) & (Product.quantity <= threshold), 1), else_=0)).label("low_stock"),
        func.sum(case(((Product.quantity > 0) & _attr_matches(_PENDING_RE), 1), else_=0)).label("pending"),
        func.sum(case((_fined_car(), 1), else_=0)).label("with_penalties"),
        func.sum(case((_incomplete_car(), 1), else_=0)).label("incomplete"),
        # Only car companies give each product a chassis and plate.
        (func.sum(case((_unassigned_car(), 1), else_=0)) if user.get("layout") == "car" else literal(0)).label("unassigned"),
    ).one()

    return _scrub(user, {
        "success": True,
        "data": {
            "stock_value": float(row.stock_value),
            "cost_value": float(row.cost_value),
            "potential_profit": float(row.potential_profit),
            "total_products": int(row.total_products),
            "total_quantity": int(row.total_quantity),
            "out_of_stock": int(row.out_of_stock or 0),
            "low_stock": int(row.low_stock or 0),
            "pending": int(row.pending or 0),
            "with_penalties": int(row.with_penalties or 0),
            "incomplete": int(row.incomplete or 0),
            "unassigned": int(row.unassigned or 0),
        },
    })


# -----------------------------
# STOCK ALERTS (for report-service)
# -----------------------------
@router.get("/stock-alerts")
def get_stock_alerts(
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    threshold: int = 10,
):
    if not user["shop_id"]:
        return _scrub(user, {"success": True, "data": []})

    items = db.query(Product).filter(
        Product.shop_id == user["shop_id"],
        Product.quantity <= threshold,
    ).order_by(Product.quantity.asc()).all()

    return _scrub(user, {
        "success": True,
        "data": [
            {
                "id": p.id,
                "name": p.name,
                "quantity": p.quantity,
                "cost_price": float(p.cost_price),
                "selling_price": float(p.selling_price),
                "supplier_id": p.supplier_id,
            }
            for p in items
        ],
    })


# -----------------------------
# GET ALL PRODUCTS
# -----------------------------
@router.get("/")
@router.get("", include_in_schema=False)
def get_products(
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    page: int = 1,
    limit: int = 10,
    q: str | None = None,         # name / barcode search (backed by the trigram index)
    category: str | None = None,
    stock: str | None = None,     # "low" | "out" | "restock" | "in"
    status: str | None = None,    # car companies: "in_stock" | "available" | "pending" | "sold" | "penalties" | "incomplete" | "unassigned"
    threshold: int = 10,          # the shop's low-stock threshold, for stock="low"/"in"
    name: str | None = None,      # exact name: one car model's vehicles
    ids: str | None = None,       # only these products (comma-separated), e.g. the cars rented now
    exclude_ids: str | None = None,  # all but these (e.g. "available" minus the rented cars)
):
    page = max(page, 1)
    limit = min(max(limit, 1), 1000)
    if not user["shop_id"]:
        return _scrub(user, {"success": True, "data": {"items": [], "total": 0, "page": page, "limit": limit}})

    offset = (page - 1) * limit

    query = _filter_products(
        db.query(Product).filter(Product.shop_id == user["shop_id"]),
        q, category, stock, status, threshold, name, ids, exclude_ids,
    )

    total = query.count()
    # Full images can be several MB per product — lists only send the thumbnail.
    # Newest first, with id as a tie-breaker so pages never overlap or skip rows.
    query = query.options(defer(Product.images)).order_by(Product.created_at.desc(), Product.id)
    products = query.offset(offset).limit(limit).all()
    return _list_page(user, products, total, page, limit)


# -----------------------------
# CAR MODELS (vehicles grouped by name)
# -----------------------------
@router.get("/models")
def get_models(
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    q: str | None = None,
    status: str | None = None,    # as for GET /products
    ids: str | None = None,
    exclude_ids: str | None = None,
):
    """Each car name once, with how many vehicles match the filters and how
    many of those are pending or still need their chassis / plate."""
    if not user["shop_id"]:
        return {"success": True, "data": []}
    query = _filter_products(
        db.query(Product).filter(Product.shop_id == user["shop_id"]), q, None, None, status, 10, None,
        ids, exclude_ids,
    )
    rows = (
        query.with_entities(
            Product.name,
            func.count(Product.id).label("count"),
            func.sum(case((Product.quantity > 0, 1), else_=0)).label("in_stock"),
            func.sum(case(((Product.quantity > 0) & _attr_matches(_PENDING_RE), 1), else_=0)).label("pending"),
            func.sum(case((_unassigned_car(), 1), else_=0)).label("unassigned"),
            func.min(Product.selling_price).label("min_price"),
            func.max(Product.selling_price).label("max_price"),
            func.max(Product.created_at).label("last_added"),
        )
        .group_by(Product.name)
        .order_by(Product.name)
        .limit(500)
        .all()
    )
    return {
        "success": True,
        "data": [
            {
                "name": r.name,
                "count": int(r.count),
                "in_stock": int(r.in_stock or 0),
                "pending": int(r.pending or 0),
                "unassigned": int(r.unassigned or 0),
                "min_price": float(r.min_price) if r.min_price is not None else None,
                "max_price": float(r.max_price) if r.max_price is not None else None,
                "last_added": r.last_added.isoformat() if r.last_added else None,
            }
            for r in rows
        ],
    }


def _id_list(value: str | None) -> list[str]:
    return [x for x in (v.strip() for v in (value or "").split(",")) if x][:1000]


def _filter_products(query, q, category, stock, status, threshold, name, ids=None, exclude_ids=None):
    """The list filters shared by GET /products and GET /products/models."""
    if ids is not None:  # present but empty: nothing matches
        query = query.filter(Product.id.in_(_id_list(ids)))
    if _id_list(exclude_ids):
        query = query.filter(~Product.id.in_(_id_list(exclude_ids)))
    if name:
        query = query.filter(Product.name == name)
    if q and q.strip():
        term = f"%{q.strip()}%"
        # attributes holds e.g. a car's plate/chassis numbers as JSON text.
        query = query.filter(Product.name.ilike(term) | Product.barcode.ilike(term) | Product.attributes.ilike(term))
    if category:
        query = query.filter(Product.category == category)
    if stock == "out":
        query = query.filter(Product.quantity == 0)
    elif stock == "low":
        query = query.filter(Product.quantity > 0, Product.quantity <= threshold)
    elif stock == "restock":  # low + out of stock
        query = query.filter(Product.quantity <= threshold)
    elif stock == "in":
        query = query.filter(Product.quantity > threshold)

    if status == "in_stock":  # not sold yet: available + pending
        query = query.filter(Product.quantity > 0)
    elif status == "sold":
        query = query.filter(Product.quantity == 0)
    elif status == "pending":
        query = query.filter(Product.quantity > 0, _attr_matches(_PENDING_RE))
    elif status == "available":
        query = query.filter(Product.quantity > 0, ~_attr_matches(_PENDING_RE))
    elif status == "penalties":
        query = query.filter(_fined_car())
    elif status == "incomplete":
        query = query.filter(_incomplete_car())
    elif status == "unassigned":
        query = query.filter(_unassigned_car())
    return query


def _list_page(user: dict, products, total: int, page: int, limit: int) -> dict:
    items = []

    photos = _photos_on(user)
    for p in products:
        profit, percent = calculate_profit(p.cost_price, p.selling_price)

        items.append({
            "id": p.id,
            "name": p.name,
            "description": p.description,
            "supplier_id": p.supplier_id,
            "cost_price": float(p.cost_price),
            "selling_price": float(p.selling_price),
            "quantity": p.quantity,
            "category": p.category,
            "thumbnail": p.thumbnail if photos else None,
            "attributes": p.attributes,
            "created_at": p.created_at.isoformat() if p.created_at else None,
            "profit_status": "profit" if profit >= 0 else "loss",
            "profit_money": float(profit),
            "profit_percent": percent
        })

    return _scrub(user, {
        "success": True,
        "data": {
            "items": items,
            "total": total,
            "page": page,
            "limit": limit
        }
    })


# -----------------------------
# CREATE PRODUCT
# -----------------------------
@router.post("/")
@router.post("", include_in_schema=False)
def create_product(
    payload: ProductCreate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    authorization: str = Header(None)
):
    if not user["shop_id"]:
        raise HTTPException(status_code=400, detail="You need a shop before adding products")

    try:
        validate_supplier(
            payload.supplier_id,
            user["shop_id"],
            (authorization or "").replace("Bearer ", "")
        )

        if _is_car(user):
            # One vehicle per entry: no restocking, chassis and plate required.
            if payload.quantity != 1:
                raise HTTPException(status_code=400, detail=_ONE_CAR)
            _require_car_ids(payload.attributes)
        _ensure_unique_car(db, user["shop_id"], payload.attributes)
        # Car companies pick the name from Settings → Car names.
        payload.name = check_car_name(payload.name, user, (authorization or "").replace("Bearer ", ""))

        selling_price = payload.selling_price or payload.cost_price

        product = Product(
            shop_id=user["shop_id"],
            supplier_id=payload.supplier_id,
            name=payload.name,
            description=payload.description,
            cost_price=payload.cost_price,
            selling_price=selling_price,
            quantity=payload.quantity,
            barcode=payload.barcode,
            category=payload.category,
            images=payload.images if _photos_on(user) else None,
            thumbnail=payload.thumbnail if _photos_on(user) else None,
            attributes=payload.attributes,
        )

        db.add(product)
        db.flush()
        emit(db, user, "product.created", _live(product))
        db.commit()
        db.refresh(product)

        profit, percent = calculate_profit(
            product.cost_price,
            product.selling_price
        )

        return _scrub(user, {
            "success": True,
            "message": "Product created successfully",
            "data": {
                "id": product.id,
                "name": product.name,
                "supplier_id": product.supplier_id,
                "cost_price": float(product.cost_price),
                "selling_price": float(product.selling_price),
                "profit_money": float(profit),
                "profit_percent": percent
            }
        })

    except StarletteHTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))


# -----------------------------
# STOCK IN (retired)
# -----------------------------
# Car companies used to add "10 BYD Yuan Up" at once and give each car its
# chassis and plate later. Now every vehicle is added on its own with both
# numbers, so this only tells older apps what to do instead.
@router.post("/stock")
def stock_in(user: dict = Depends(get_current_user)):
    raise HTTPException(
        status_code=410,
        detail="Stock in by count has been removed. Add each vehicle on its own with its chassis and plate number.",
    )


# -----------------------------
# ASSIGN CHASSIS / PLATE (car companies)
# -----------------------------
_ASSIGN_FIELDS = ("chassis_no", "plate_no", "color")


@router.post("/assign")
def assign_cars(
    payload: AssignCars,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    if not user["shop_id"]:
        raise HTTPException(status_code=400, detail="You need a shop before adding products")

    ids = [c.id for c in payload.cars]
    if len(set(ids)) != len(ids):
        raise HTTPException(status_code=400, detail="A car is listed twice")

    try:
        products = {
            p.id: p for p in db.query(Product).options(defer(Product.images))
            .filter(Product.shop_id == user["shop_id"], Product.id.in_(ids)).all()
        }
        if len(products) != len(ids):
            raise HTTPException(status_code=404, detail="Product not found")

        # Each car's details as they'll be saved; blank fields stay as they are.
        final = []
        for c in payload.cars:
            p = products[c.id]
            old = _parse_attrs(p.attributes)
            new = dict(old)
            for k in _ASSIGN_FIELDS:
                v = " ".join((getattr(c, k) or "").split())
                if v:
                    new[k] = v if k == "color" else v.upper()
            final.append((p, old, new))
        changes = [(p, old, new) for p, old, new in final if new != old]

        # No two cars in this list may share a chassis or plate…
        seen = {}
        for p, _, new in final:
            for k, label in _UNIQUE_CAR_IDS:
                key = _car_key(new.get(k))
                if not key:
                    continue
                if (k, key) in seen:
                    raise HTTPException(status_code=409, detail={
                        "field": k, "car_id": p.id, "product_id": seen[(k, key)].id,
                        "product_name": seen[(k, key)].name,
                        "message": f"Two cars in this list have the same {label}.",
                    })
                seen[(k, key)] = p

        # …nor with any other vehicle of the shop (sold ones included). Only
        # values that change are checked, as when one car is edited.
        wanted = {}
        for p, old, new in changes:
            for k, _ in _UNIQUE_CAR_IDS:
                key = _car_key(new.get(k))
                if key and key != _car_key(old.get(k)):
                    wanted[(k, key)] = p
        if wanted:
            others = (
                db.query(Product.id, Product.name, Product.attributes)
                .filter(Product.shop_id == user["shop_id"], Product.id.notin_(ids))
                .filter(or_(*[Product.attributes.ilike(f'%"{k}"%') for k, _ in _UNIQUE_CAR_IDS]))
                .all()
            )
            for other_id, other_name, other_attrs in others:
                a = _parse_attrs(other_attrs)
                for k, label in _UNIQUE_CAR_IDS:
                    p = wanted.get((k, _car_key(a.get(k))))
                    if p is not None:
                        raise HTTPException(status_code=409, detail={
                            "field": k, "car_id": p.id, "product_id": other_id, "product_name": other_name,
                            "message": f'Another vehicle ("{other_name}") already has this {label}.',
                        })

        for p, old, new in changes:
            prev_car = _car_state(p.attributes)
            p.attributes = json.dumps(new, ensure_ascii=False)
            emit(db, user, "product.updated", _live(
                p,
                prev_quantity=p.quantity,
                prev_penalty_count=prev_car["penalty_count"],
                prev_sale_status=prev_car["sale_status"],
            ))
        db.commit()

        return {"success": True, "message": f"{len(changes)} vehicles updated", "data": {"updated": len(changes)}}

    except StarletteHTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))


# -----------------------------
# COVERS (sharp photos for the mobile app)
# -----------------------------
# Lists carry a 160px thumbnail; the app's cards and stories want something
# sharper without downloading each full 1280px photo. This returns each
# product's first photo resized to `size` px (longest side), as a JPEG data
# URL, cached in memory per photo and size.
_COVER_CACHE: "OrderedDict[tuple, str]" = OrderedDict()
_COVER_CACHE_MAX = 400


def _first_image(images, thumbnail):
    try:
        lst = json.loads(images) if images else []
    except ValueError:
        lst = []
    if isinstance(lst, list):
        for it in lst:
            if isinstance(it, str) and it.startswith("data:"):
                return it
    return thumbnail if isinstance(thumbnail, str) and thumbnail.startswith("data:") else None


def _resize_data_url(data_url: str, size: int) -> str:
    try:
        from PIL import Image  # optional: without Pillow the photo goes as stored
    except ImportError:
        return data_url
    try:
        raw = base64.b64decode(data_url.split(",", 1)[1])
        img = Image.open(io.BytesIO(raw))
        if max(img.size) <= size:
            return data_url
        img = img.convert("RGB")
        img.thumbnail((size, size), Image.LANCZOS)
        out = io.BytesIO()
        img.save(out, format="JPEG", quality=82, optimize=True, progressive=True)
        return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()
    except Exception:
        return data_url


@router.get("/covers")
def get_covers(
    ids: str,
    size: int = 640,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    if not user["shop_id"] or not _photos_on(user):
        return {"success": True, "data": {}}
    wanted = [i for i in dict.fromkeys(x.strip() for x in ids.split(",")) if i][:30]
    size = min(max(size, 160), 1280)
    rows = (
        db.query(Product.id, Product.images, Product.thumbnail)
        .filter(Product.shop_id == user["shop_id"], Product.id.in_(wanted))
        .all()
    )
    out = {}
    for pid, images, thumbnail in rows:
        src = _first_image(images, thumbnail)
        if not src:
            continue
        key = (pid, len(src), src[-32:], size)
        cover = _COVER_CACHE.get(key)
        if cover is None:
            cover = _resize_data_url(src, size)
            _COVER_CACHE[key] = cover
            while len(_COVER_CACHE) > _COVER_CACHE_MAX:
                _COVER_CACHE.popitem(last=False)
        else:
            _COVER_CACHE.move_to_end(key)
        out[pid] = cover
    return {"success": True, "data": out}


# -----------------------------
# CAR DEPOSITS (for the ledger; other services only)
# -----------------------------
@router.get("/ledger-deposits")
def ledger_deposits(
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Every car of the business that holds deposits (booking payments made
    on the Vehicles page or copied from a proforma), sold cars included:
    sale-service posts them to the general ledger. Signed service calls only."""
    if not user.get("internal"):
        raise HTTPException(status_code=403, detail="Not available.")
    if not user["shop_id"]:
        return {"success": True, "data": []}
    rows = (
        db.query(Product.id, Product.name, Product.attributes)
        .filter(Product.shop_id == user["shop_id"], func.coalesce(Product.attributes, "").like('%"deposits"%'))
        .all()
    )
    out = []
    for pid, name, attributes in rows:
        a = _parse_attrs(attributes)
        deposits = a.get("deposits") or []
        if isinstance(deposits, str):
            try:
                deposits = json.loads(deposits or "[]")
            except ValueError:
                deposits = []
        deposits = [d for d in deposits if isinstance(d, dict)] if isinstance(deposits, list) else []
        if not deposits:
            continue
        out.append({
            "product_id": pid, "name": name, "plate_no": a.get("plate_no") or "",
            "buyer_name": a.get("buyer_name") or "", "buyer_customer_id": a.get("buyer_customer_id") or "",
            "deposits": deposits,
        })
    return {"success": True, "data": out}


# -----------------------------
# GET SINGLE PRODUCT
# -----------------------------
@router.get("/{product_id}")
def get_product(
    product_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user)
):
    product = get_product_or_404(db, product_id, user["shop_id"])

    profit, percent = calculate_profit(
        product.cost_price,
        product.selling_price
    )

    return _scrub(user, {
        "success": True,
        "data": {
            "id": product.id,
            "name": product.name,
            "supplier_id": product.supplier_id,
            "description": product.description,
            "category": product.category,
            "images": product.images if _photos_on(user) else None,
            "thumbnail": product.thumbnail if _photos_on(user) else None,
            "attributes": product.attributes,
            "cost_price": float(product.cost_price),
            "selling_price": float(product.selling_price),
            "quantity": product.quantity,
            "profit_money": float(profit),
            "profit_percent": percent
        }
    })


# -----------------------------
# UPDATE PRODUCT
# -----------------------------
@router.put("/{product_id}")
def update_product(
    product_id: str,
    payload: ProductUpdate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    authorization: str = Header(None)
):
    try:
        product = get_product_or_404(db, product_id, user["shop_id"])

        update_data = payload.model_dump(exclude_unset=True)

        if not _photos_on(user) and any(k in update_data for k in _PHOTO_FIELDS):
            # An older app saving a product also sends its (hidden, so empty)
            # photos: leave the stored ones alone. Adding only a photo is
            # refused, so that app doesn't say it was saved.
            update_data = {k: v for k, v in update_data.items() if k not in _PHOTO_FIELDS}
            if not update_data:
                raise HTTPException(status_code=403, detail="Product photos are turned off for now.")

        # A renamed car's name must come from Settings → Car names.
        if "name" in update_data and update_data["name"] != product.name:
            update_data["name"] = check_car_name(update_data["name"], user, (authorization or "").replace("Bearer ", ""))

        if "supplier_id" in update_data:
            validate_supplier(
                update_data["supplier_id"],
                user["shop_id"],
                (authorization or "").replace("Bearer ", "")
            )

        if _is_car(user):
            # A sale takes a car to 0 and a cancelled sale brings it back to
            # 1; nothing adds more of the same car. (A few old rows hold more
            # than 1: they may still go down, never up.)
            qty = update_data.get("quantity")
            if qty is not None and qty > 1 and qty > product.quantity:
                raise HTTPException(status_code=400, detail=_ONE_CAR)
            if "attributes" in update_data:
                _keep_car_ids(update_data["attributes"], product.attributes)

        if "attributes" in update_data:
            _ensure_unique_car(db, user["shop_id"], update_data["attributes"],
                               exclude_id=product.id, previous=product.attributes)

        prev_quantity = product.quantity
        prev_car = _car_state(product.attributes)
        for key, value in update_data.items():
            setattr(product, key, value)

        if product.selling_price is None:
            product.selling_price = product.cost_price

        emit(db, user, "product.updated", _live(
            product,
            prev_quantity=prev_quantity,
            prev_penalty_count=prev_car["penalty_count"],
            prev_sale_status=prev_car["sale_status"],
        ))
        db.commit()
        db.refresh(product)

        profit, percent = calculate_profit(
            product.cost_price,
            product.selling_price
        )

        return _scrub(user, {
            "success": True,
            "message": "Product updated successfully",
            "data": {
                "id": product.id,
                "name": product.name,
                "supplier_id": product.supplier_id,
                "cost_price": float(product.cost_price),
                "selling_price": float(product.selling_price),
                "profit_money": float(profit),
                "profit_percent": percent
            }
        })

    except StarletteHTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))


# -----------------------------
# DELETE PRODUCT
# -----------------------------
@router.delete("/{product_id}")
def delete_product(
    product_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user)
):
    try:
        product = get_product_or_404(db, product_id, user["shop_id"])

        emit(db, user, "product.deleted", {"id": product.id, "name": product.name})
        db.delete(product)
        db.commit()

        return {
            "success": True,
            "message": "Product deleted successfully"
        }

    except StarletteHTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))