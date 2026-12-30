from datetime import date, datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Header, Query
from sqlalchemy import func
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.models.debt import Debt
from app.models.proforma import Proforma
from app.models.sale import Sale
from app.models.printed import PrintedDocument  # noqa: F401  (table for create_all)
from app.schemas.sale import SaleCreate, SaleRefund
from app.core.security import expenses_only, get_current_user, hides_financials
from app.core.product_client import get_product, update_product_stock
from app.core.events import emit
from app.core import doc_code, refunds
from app.api.routes.rentals import refuse_if_rented
from app.ebm import service as ebm
from app.ebm.service import sale_lock

router = APIRouter(prefix="/sales", tags=["Sales"])

_KIGALI = timezone(timedelta(hours=2))  # no summer time in Rwanda


# Money fields a car company's staff must not see (see hides_financials).
# Each sale's own total stays visible — staff record and print sales.
_FINANCIAL_KEYS = {"profit", "cost_at_sale", "revenue", "refunded"}


def _scrub(user: dict, value):
    """Blank out financial fields for users who may not see them."""
    if not hides_financials(user):
        return value
    if isinstance(value, dict):
        return {k: (None if k in _FINANCIAL_KEYS else _scrub(user, v)) for k, v in value.items()}
    if isinstance(value, list):
        return [_scrub(user, v) for v in value]
    return value


# ─────────────────────────────────────────
# HELPERS
# ─────────────────────────────────────────

def _get_or_404(db: Session, sale_id: str, shop_id: str) -> Sale:
    s = db.query(Sale).filter(Sale.id == sale_id, Sale.shop_id == shop_id).first()
    if not s:
        raise HTTPException(status_code=404, detail="Sale not found")
    return s


def _fmt(s: Sale) -> dict:
    return {
        "id": s.id,
        "shop_id": s.shop_id,
        "product_id": s.product_id,
        "product_name": s.product_name,
        "customer_id": s.customer_id,
        "quantity": s.quantity,
        "unit_price": float(s.unit_price),
        "cost_at_sale": float(s.cost_at_sale) if s.cost_at_sale is not None else None,
        "total_amount": float(s.total_amount),
        "profit": float(s.profit) if s.profit is not None else None,
        "notes": s.notes,
        "payment_method": s.payment_method,
        "amount_paid": float(s.amount_paid) if s.amount_paid is not None else None,
        "created_at": s.created_at.isoformat() if s.created_at else None,
        # A refund row says which sale it gives back; a sale, how much came back.
        "refund_of": s.refund_of,
        "refund_reason": s.refund_reason,
        "refunded_by": s.refunded_by,
        "refunded_quantity": s.refunded_quantity or 0,
    }


def _live(s: Sale) -> dict:
    """A sale as live apps receive it (created_at is set by the database
    only on commit, so the event's own time stands in for it)."""
    d = _fmt(s)
    d.pop("notes", None)
    return d


def _refuse_if_declared(db: Session, sale: Sale) -> None:
    """A sale on an RRA EBM receipt is declared to RRA: only a refund undoes it."""
    reason = sale_lock(db, sale.shop_id, sale.id)
    if reason:
        raise HTTPException(status_code=409, detail=reason)


def _token(authorization: str | None) -> str:
    return authorization.replace("Bearer ", "") if authorization else ""


# ─────────────────────────────────────────
# LIST SALES
# ─────────────────────────────────────────

@router.get("/")
@router.get("", include_in_schema=False)
def list_sales(
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    page: int = 1,
    limit: int = 25,
    from_date: str | None = None,
    to_date: str | None = None,
    product_id: str | None = None,  # e.g. who bought this car (latest first)
    customer_id: str | None = None,  # everything one customer bought
    search: str | None = Query(None, alias="q"),  # what was sold (the app's search)
):
    if not user["shop_id"]:
        return _scrub(user, {"success": True, "data": {"items": [], "total": 0, "page": page, "limit": limit}})

    q = db.query(Sale).filter(Sale.shop_id == user["shop_id"])
    if product_id:
        # Who has it now: refunds, and sales wholly refunded, don't count.
        q = q.filter(Sale.product_id == product_id, Sale.refund_of.is_(None), Sale.refunded_quantity < Sale.quantity)
    if customer_id:
        q = q.filter(Sale.customer_id == customer_id)
    if search and search.strip():
        q = q.filter(Sale.product_name.ilike(f"%{search.strip()}%"))

    if from_date:
        q = q.filter(Sale.created_at >= datetime.fromisoformat(from_date + "T00:00:00"))
    if to_date:
        q = q.filter(Sale.created_at <= datetime.fromisoformat(to_date + "T23:59:59"))

    q = q.order_by(Sale.created_at.desc())
    total = q.count()
    refund_rows = q.filter(Sale.refund_of.isnot(None)).count()
    items = q.offset((page - 1) * limit).limit(limit).all()

    return _scrub(user, {
        "success": True,
        "data": {
            "items": [_fmt(s) for s in items],
            "total": total,
            "refunds": refund_rows,  # of `total`, how many are refunds and not sales
            "page": page,
            "limit": limit,
        },
    })


@router.get("/by-customer")
def sales_by_customer(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """For the Customers page: how many sales each customer has (refunded ones
    left out) and what they still owe on them."""
    if not user["shop_id"]:
        return {"success": True, "data": []}
    mine = (Sale.shop_id == user["shop_id"], Sale.customer_id.isnot(None), Sale.refund_of.is_(None))
    count = dict(
        db.query(Sale.customer_id, func.count(Sale.id))
        .filter(*mine, Sale.refunded_quantity < Sale.quantity).group_by(Sale.customer_id).all()
    )
    owed = dict(
        db.query(Sale.customer_id, func.sum(Debt.amount_owed - Debt.amount_paid))
        .join(Debt, Debt.sale_id == Sale.id)
        .filter(*mine, Debt.shop_id == user["shop_id"], Debt.is_paid.is_(False)).group_by(Sale.customer_id).all()
    )
    return {"success": True, "data": [
        {"customer_id": c, "sales": int(count.get(c, 0)), "owed": max(0.0, float(owed.get(c) or 0))}
        for c in count.keys() | owed.keys() if c
    ]}


# ─────────────────────────────────────────
# SUMMARY (for report-service)
# ─────────────────────────────────────────

@router.get("/summary")
def get_summary(
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    from_date: str | None = None,
    to_date: str | None = None,
):
    if not user["shop_id"]:
        return _scrub(user, {
            "success": True,
            "data": {
                "revenue": 0.0, "profit": 0.0, "items_sold": 0,
                "sales_count": 0, "unique_customers": 0,
            },
        })

    q = db.query(Sale).filter(Sale.shop_id == user["shop_id"])
    if from_date:
        q = q.filter(Sale.created_at >= datetime.fromisoformat(from_date + "T00:00:00"))
    if to_date:
        q = q.filter(Sale.created_at <= datetime.fromisoformat(to_date + "T23:59:59"))

    row = q.with_entities(
        func.coalesce(func.sum(Sale.total_amount), 0).label("revenue"),
        func.coalesce(func.sum(Sale.profit), 0).label("profit"),
        func.coalesce(func.sum(Sale.quantity), 0).label("items_sold"),
        func.count(Sale.id).filter(Sale.refund_of.is_(None)).label("sales_count"),
        func.count(func.distinct(Sale.customer_id)).filter(Sale.refund_of.is_(None)).label("unique_customers"),
        func.coalesce(func.sum(-Sale.total_amount).filter(Sale.refund_of.isnot(None)), 0).label("refunded"),
        func.count(Sale.id).filter(Sale.refund_of.isnot(None)).label("refunds_count"),
    ).one()

    return _scrub(user, {
        "success": True,
        "data": {
            "revenue": float(row.revenue),
            "profit": float(row.profit),
            "items_sold": int(row.items_sold),
            "sales_count": int(row.sales_count),
            "unique_customers": int(row.unique_customers),
            # Already taken off revenue, profit and items sold.
            "refunded": float(row.refunded),
            "refunds_count": int(row.refunds_count),
        },
    })


# ─────────────────────────────────────────
# DAILY BREAKDOWN (for report-service)
# ─────────────────────────────────────────

@router.get("/daily")
def get_daily(
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    days: int = 14,
):
    if not user["shop_id"]:
        return _scrub(user, {"success": True, "data": []})

    since = datetime.now(timezone.utc) - timedelta(days=days)
    q = db.query(Sale).filter(
        Sale.shop_id == user["shop_id"],
        Sale.created_at >= since,
    )

    rows = q.with_entities(
        func.date(Sale.created_at).label("day"),
        func.coalesce(func.sum(Sale.total_amount), 0).label("revenue"),
        func.coalesce(func.sum(Sale.profit), 0).label("profit"),
        func.count(Sale.id).filter(Sale.refund_of.is_(None)).label("sales_count"),
    ).group_by(func.date(Sale.created_at)).order_by(func.date(Sale.created_at)).all()

    return _scrub(user, {
        "success": True,
        "data": [
            {
                "day": str(r.day),
                "revenue": float(r.revenue),
                "profit": float(r.profit),
                "sales_count": int(r.sales_count),
            }
            for r in rows
        ],
    })


# ─────────────────────────────────────────
# GROWTH (candlesticks on the car accountant's Home)
# ─────────────────────────────────────────

def growth_candles(by_day: dict, today: date, weeks: int) -> list[dict]:
    """One candle a week. What moves is everything sold so far, refunds taken
    off: where it stood when the week began and ended, and its highest and
    lowest. Sent as a share of the highest point, so the chart gives the shape
    of the growth and never an amount."""
    def level(day: date) -> float:
        return sum(v for d, v in by_day.items() if d <= day)
    monday = today - timedelta(days=today.weekday())
    out = []
    for w in range(weeks - 1, -1, -1):
        start = monday - timedelta(weeks=w)
        run = [level(start + timedelta(days=i)) for i in range(-1, 7) if start + timedelta(days=i) <= today]
        out.append({"week": start.isoformat(), "open": run[0], "close": run[-1], "high": max(run), "low": min(run)})
    top = max((abs(c[k]) for c in out for k in ("high", "low")), default=0)
    if not top:
        return []
    return [{k: v if k == "week" else round(v / top * 100, 1) for k, v in c.items()} for c in out]


@router.get("/growth")
def get_growth(
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    weeks: int = Query(26, ge=4, le=52),
):
    """Besides those who see the business's money figures, a car company's
    accountant reads this: no amounts, nothing about single sales."""
    if hides_financials(user) and not expenses_only(user):
        raise HTTPException(status_code=403, detail="Only the business owner can view this.")
    if not user["shop_id"]:
        return {"success": True, "data": []}
    today = datetime.now(_KIGALI).date()
    day = func.date(func.timezone("Africa/Kigali", Sale.created_at)).label("day")
    rows = (db.query(day, func.coalesce(func.sum(Sale.total_amount), 0).label("total"))
            .filter(Sale.shop_id == user["shop_id"]).group_by("day").all())
    return {"success": True, "data": growth_candles({r.day: float(r.total) for r in rows}, today, weeks)}


# ─────────────────────────────────────────
# TOP PRODUCTS (for report-service)
# ─────────────────────────────────────────

@router.get("/top-products")
def get_top_products(
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    limit: int = 10,
    from_date: str | None = None,
    to_date: str | None = None,
):
    if not user["shop_id"]:
        return _scrub(user, {"success": True, "data": []})

    q = db.query(Sale).filter(Sale.shop_id == user["shop_id"])
    if from_date:
        q = q.filter(Sale.created_at >= datetime.fromisoformat(from_date + "T00:00:00"))
    if to_date:
        q = q.filter(Sale.created_at <= datetime.fromisoformat(to_date + "T23:59:59"))

    rows = q.with_entities(
        Sale.product_id,
        Sale.product_name,
        func.sum(Sale.quantity).label("qty_sold"),
        func.sum(Sale.total_amount).label("revenue"),
        func.sum(Sale.profit).label("profit"),
    ).group_by(Sale.product_id, Sale.product_name).having(func.sum(Sale.quantity) > 0).order_by(
        func.sum(Sale.total_amount).desc()
    ).limit(limit).all()

    return _scrub(user, {
        "success": True,
        "data": [
            {
                "product_id": r.product_id,
                "product_name": r.product_name,
                "qty_sold": int(r.qty_sold),
                "revenue": float(r.revenue),
                "profit": float(r.profit) if r.profit else 0.0,
            }
            for r in rows
        ],
    })


# ─────────────────────────────────────────
# CREATE SALE
# ─────────────────────────────────────────

@router.post("/")
@router.post("", include_in_schema=False)
def create_sale(
    payload: SaleCreate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    authorization: str = Header(None),
    # "defer": the web checkout signs its whole basket as one RRA receipt itself.
    x_higoverse_ebm: str | None = Header(None),
):
    if not user["shop_id"]:
        raise HTTPException(status_code=400, detail="You need a shop before recording sales")
    # RRA EBM on: no sale while RRA's VSDC can't sign it.
    ebm_on = ebm.guard_sale(db, user["shop_id"]) is not None
    # Car companies sell every vehicle to a named customer (the app collects
    # their full name, phone, ID and address before this call).
    if user.get("layout") == "car" and not (payload.customer_id or "").strip():
        raise HTTPException(status_code=400, detail="Choose the customer buying this car.")
    # A rented car is for sale only once its rental period is over.
    refuse_if_rented(db, user["shop_id"], payload.product_id)

    token = _token(authorization)
    product = get_product(payload.product_id, token)

    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    if product["quantity"] < payload.quantity:
        raise HTTPException(
            status_code=400,
            detail=f"Insufficient stock. Available: {product['quantity']}",
        )

    cost = float(product.get("cost_price", 0))
    price = float(payload.unit_price)
    total = price * payload.quantity
    profit = (price - cost) * payload.quantity

    # Reduce stock BEFORE committing the sale so a stock-update failure
    # doesn't leave a sale with no corresponding inventory change.
    new_qty = product["quantity"] - payload.quantity
    stock_ok = update_product_stock(payload.product_id, new_qty, product, token)
    if not stock_ok:
        raise HTTPException(
            status_code=503,
            detail="Could not update product stock. Sale not recorded.",
        )

    sale = Sale(
        shop_id=user["shop_id"],
        product_id=payload.product_id,
        product_name=product.get("name"),
        customer_id=payload.customer_id,
        quantity=payload.quantity,
        unit_price=payload.unit_price,
        cost_at_sale=cost,
        total_amount=total,
        profit=profit,
        notes=payload.notes,
        payment_method=payload.payment_method,
        amount_paid=float(payload.amount_paid) if payload.amount_paid is not None else None,
    )
    db.add(sale)
    db.flush()
    emit(db, user, "sale.created", _live(sale))
    if user.get("layout") == "car" and sale.customer_id:
        _close_proformas(db, user, sale)
    db.commit()
    db.refresh(sale)

    out = {"success": True, "message": "Sale recorded successfully", "data": _fmt(sale)}
    # Every sale is declared to RRA, from any app (the mobile app included).
    if ebm_on and (x_higoverse_ebm or "").lower() != "defer":
        out["ebm"] = ebm.sign_new_sales(db, user, token, [sale.id])
    return _scrub(user, out)


def _close_proformas(db: Session, user: dict, sale: Sale) -> None:
    """A car pending on a proforma was sold to its customer (the deposit
    that completed its price, on the Vehicles page): the proforma is sold
    once every car on it is."""
    pending = (
        db.query(Proforma)
        .filter(Proforma.shop_id == user["shop_id"], Proforma.status.in_(("approved", "accepted")),
                Proforma.customer_id == sale.customer_id)
        .all()
    )
    for p in pending:
        cars = [l.get("product_id") for l in (p.lines or []) if l.get("product_id")]
        if sale.product_id not in cars:
            continue
        ids = [*(p.sale_ids or []), sale.id]
        p.sale_ids = ids
        sold = {pid for (pid,) in db.query(Sale.product_id).filter(Sale.id.in_(ids), Sale.refunded_quantity == 0).all()}
        if all(c in sold for c in cars):
            p.status = "sold"
            p.sold_at = datetime.now(timezone.utc)
            emit(db, user, "proforma.sold", {"id": p.id, "invoice_no": p.invoice_no, "customer": p.customer or "",
                                             "grand_total": float(p.grand_total or 0), "status": p.status})


# ─────────────────────────────────────────
# PRINTED DOCUMENTS' QR CODES
# ─────────────────────────────────────────
# Every document Higoverse prints carries a signed code (core/doc_code.py)
# that only Higoverse can read: scanning it in the app opens the document,
# and only inside the business that printed it.

class PrintedIn(BaseModel):
    """A list about to be printed as a PDF (lib/printed-doc.ts)."""
    kind: str = Field(..., min_length=1, max_length=30)
    title: str = Field(..., min_length=1, max_length=200)
    period_from: str | None = Field(None, max_length=10)
    period_to: str | None = Field(None, max_length=10)
    records: int | None = Field(None, ge=0)
    total: float | None = None
    currency: str | None = Field(None, max_length=10)


@router.post("/printed")
def register_printed(payload: PrintedIn, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """Notes a printed list and gives the code for its QR (kind "D")."""
    if not user.get("shop_id"):
        raise HTTPException(status_code=400, detail="This account has no business.")
    from app.models.printed import PrintedDocument
    p = PrintedDocument(shop_id=user["shop_id"], printed_by=str(user.get("user_id") or ""),
                        printed_by_name=(user.get("name") or user.get("email") or "")[:150] or None,
                        **payload.model_dump())
    db.add(p)
    db.commit()
    return {"success": True, "data": {"code": doc_code.make("D", p.shop_id, p.id)}}


def _check_code(code: str, user: dict, db: Session) -> tuple[str, dict]:
    found = doc_code.parse(code, user["shop_id"] or "")
    if found and found[0] == "L":
        from app.api.routes.rentals import _fmt as _fmt_rental
        from app.models.rental import CarRental
        r = db.query(CarRental).filter(CarRental.id == found[1], CarRental.shop_id == user["shop_id"]).first()
        if r:
            return "rental", _fmt_rental(r)
    if found and found[0] == "D":
        from app.models.printed import PrintedDocument
        p = db.query(PrintedDocument).filter(PrintedDocument.id == found[1], PrintedDocument.shop_id == user["shop_id"]).first()
        if p:
            # Money totals only for those who may see them (car company staff don't).
            show_money = not hides_financials(user)
            return "printed", {
                "kind": p.kind, "title": p.title, "period_from": p.period_from, "period_to": p.period_to,
                "records": p.records, "total": float(p.total) if (p.total is not None and show_money) else None,
                "currency": p.currency, "printed_by_name": p.printed_by_name,
                "printed_at": p.created_at.isoformat() if p.created_at else None,
            }
    if found and found[0] == "R":
        sale = db.query(Sale).filter(Sale.id == found[1], Sale.shop_id == user["shop_id"]).first()
        if sale:
            return "receipt", _scrub(user, _fmt(sale))
    if found and found[0] == "P":
        from app.api.routes.proforma import _fmt as _fmt_proforma   # proforma imports this module
        from app.models.proforma import Proforma
        p = db.query(Proforma).filter(Proforma.id == found[1], Proforma.shop_id == user["shop_id"]).first()
        if p:
            return "proforma", _fmt_proforma(p)
    # Another business's proforma (a customer or a bank checking one): genuine
    # if its own business signed it. Shows who issued it and what it offers;
    # no prices, and not the customer's contacts or IDs.
    if not found:
        from app.models.proforma import Proforma
        parts = (code or "").strip().split(".")
        if len(parts) == 4 and parts[1] == "P":
            p = db.query(Proforma).filter(Proforma.id == parts[2]).first()
            if p and doc_code.parse(code, p.shop_id) == ("P", p.id):
                return "proforma_external", _external_proforma(p)
    raise HTTPException(status_code=404, detail="This document isn't from your business, or the code isn't a Higoverse document.")


# No prices: another business only learns what is offered, not for how much.
_LINE_KEYS = ("product_name", "qty", "car_type", "year", "color", "mileage", "energy", "battery_range",
              "chassis_no", "plate_no", "condition")


def _external_proforma(p) -> dict:
    return {
        "shop_id": p.shop_id,
        "invoice_no": p.invoice_no,
        "date": p.date,
        "valid_until": p.valid_until,
        "status": p.status,
        "customer": p.customer or "",
        "lines": [{k: l.get(k) for k in _LINE_KEYS if l.get(k) not in (None, "")} for l in (p.lines or []) if isinstance(l, dict)],
    }


@router.get("/doc-check")
def check_document(
    code: str = Query(..., max_length=200),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """A scanned receipt or proforma: {kind, data}."""
    kind, data = _check_code(code, user, db)
    return {"success": True, "kind": kind, "data": data}


@router.get("/receipt-check")
def check_receipt(
    code: str = Query(..., max_length=200),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """A scanned receipt (app 1.34.5; newer apps use /doc-check)."""
    kind, data = _check_code(code, user, db)
    if kind != "receipt":
        raise HTTPException(status_code=404, detail="This receipt isn't from your business, or the code isn't a Higoverse receipt.")
    return {"success": True, "data": data}


@router.get("/{sale_id}/receipt-code")
def receipt_code_of(
    sale_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    sale = _get_or_404(db, sale_id, user["shop_id"])
    return {"success": True, "data": {"code": doc_code.make("R", sale.shop_id, sale.id)}}


# ─────────────────────────────────────────
# GET SINGLE SALE
# ─────────────────────────────────────────

@router.get("/{sale_id}")
def get_sale(
    sale_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    return _scrub(user, {"success": True, "data": _fmt(_get_or_404(db, sale_id, user["shop_id"]))})


# ─────────────────────────────────────────
# UPDATE SALE
# ─────────────────────────────────────────

@router.put("/{sale_id}")
def update_sale(
    sale_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Kept for older apps, which still offer it: they show this reason."""
    _get_or_404(db, sale_id, user["shop_id"])
    raise HTTPException(status_code=409, detail="A recorded sale can't be changed. Refund it and record it again.")


# ─────────────────────────────────────────
# REFUND (a sale is never changed or deleted)
# ─────────────────────────────────────────

def _need_refunder(user: dict) -> None:
    if user.get("role") not in refunds.REFUND_ROLES:
        raise HTTPException(status_code=403, detail="Only the owner, an admin or a manager can refund a sale.")


def _refundable(db: Session, sale: Sale | None, quantity: int | None) -> Sale:
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found")
    _refuse_if_declared(db, sale)
    if quantity is not None and quantity < refunds.left_to_refund(sale):
        cfg = ebm.get_config(db, sale.shop_id)
        if cfg and cfg.enabled:
            raise HTTPException(status_code=400, detail="With RRA EBM on, a sale is refunded whole.")
    return sale


@router.get("/{sale_id}/refund")
def preview_refund(
    sale_id: str,
    quantity: int | None = Query(None, gt=0),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """What a refund would do, before it is made: the money to give back and
    what comes off the customer's debt."""
    _need_refunder(user)
    sale = _refundable(db, _get_or_404(db, sale_id, user["shop_id"]), quantity)
    p = refunds.plan(db, sale, quantity)
    return {"success": True, "data": {
        "quantity": p.quantity, "left": refunds.left_to_refund(sale), "total": float(p.total),
        "money_back": float(p.money_back), "off_debt": float(p.total - p.money_back) if p.debt else 0.0,
        "debt_unknown": p.debt_unknown,
    }}


@router.post("/{sale_id}/refund")
def refund_sale(
    sale_id: str,
    payload: SaleRefund,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    authorization: str = Header(None),
):
    _need_refunder(user)
    sale = _refundable(db, refunds.locked(db, user["shop_id"], sale_id), payload.quantity)
    r = refunds.refund_sale(db, user, _token(authorization), sale, quantity=payload.quantity, reason=payload.reason,
                            note=payload.note, payment_method=payload.payment_method)
    return _scrub(user, {"success": True, "message": "Sale refunded", "data": {
        "refund": _fmt(r["refund"]), "sale": _fmt(r["sale"]), "money_back": r["money_back"],
        "debt_unknown": r["debt_unknown"], "restocked": r["restocked"],
    }})


@router.delete("/{sale_id}")
def delete_sale(
    sale_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """Kept for older apps, which still offer it: they show this reason."""
    _get_or_404(db, sale_id, user["shop_id"])
    raise HTTPException(status_code=409, detail="A recorded sale can't be deleted. Refund it instead.")
