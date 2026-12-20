"""Refunds. A recorded sale is never deleted: giving the goods back adds a
refund beside it, a sale row of its own with negative quantity, total and
profit (`refund_of` = the sale), dated the day of the refund. Every total
(dashboard, reports, older app versions) nets out by itself and days that
are already over keep their figures.

The goods go back into stock. What the customer still owed on the sale's
debt comes off first; only what they had really paid is given back.
"""
import json
import logging
from dataclasses import dataclass
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.car_booking import PENDING_KEYS, attrs_of, car_deposits
from app.core.events import emit
from app.core.product_client import get_product, restock
from app.models.debt import Debt
from app.models.proforma import Proforma
from app.models.sale import Sale

log = logging.getLogger(__name__)

REFUND_ROLES = {"owner", "admin", "manager"}
REASONS = ("returned", "damaged", "wrong_item", "mistake", "other")
ZERO = Decimal("0.00")


def _d(v) -> Decimal:
    return Decimal(str(v or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def left_to_refund(sale: Sale) -> int:
    return 0 if sale.refund_of else sale.quantity - (sale.refunded_quantity or 0)


@dataclass
class Plan:
    quantity: int
    total: Decimal          # value of the goods coming back
    profit: Decimal | None
    money_back: Decimal     # what the customer is handed
    debt: Debt | None
    debt_unknown: bool      # sold on credit, but its debt couldn't be found


def _debt_of(db: Session, sale: Sale, lock: bool) -> Debt | None:
    """The debt this sale is on. A basket sold on credit has one debt, kept
    on its first sale; the others are matched by when they were recorded."""
    q = db.query(Debt).filter(Debt.shop_id == sale.shop_id)
    if lock:
        q = q.with_for_update()
    own = q.filter(Debt.sale_id == sale.id).order_by(Debt.created_at.desc()).first()
    if own:
        return own
    if (sale.notes or "").startswith("Proforma "):
        for (ids,) in db.query(Proforma.sale_ids).filter(Proforma.shop_id == sale.shop_id, Proforma.sale_ids.isnot(None)).all():
            if sale.id in (ids or []):
                return q.filter(Debt.sale_id.in_(ids)).first()
    if sale.payment_method != "debt":
        return None
    near = q.filter(Debt.sale_id.isnot(None), Debt.created_at >= sale.created_at,
                    Debt.created_at <= sale.created_at + timedelta(minutes=2)).all()
    found = []
    for d in near:
        first = db.query(Sale).filter(Sale.id == d.sale_id, Sale.shop_id == sale.shop_id).first()
        if first and first.payment_method == "debt" and first.created_at <= sale.created_at \
                and first.customer_id == sale.customer_id and _d(d.amount_owed) >= _d(sale.unit_price) * left_to_refund(sale):
            found.append(d)
    return found[0] if len(found) == 1 else None


def plan(db: Session, sale: Sale, quantity: int | None, lock: bool = False) -> Plan:
    """What refunding `quantity` of the sale (default: all that is left) does."""
    if sale.refund_of:
        raise HTTPException(status_code=400, detail="This is already a refund.")
    left = left_to_refund(sale)
    if left <= 0:
        raise HTTPException(status_code=409, detail="This sale is already refunded.")
    qty = left if quantity is None else quantity
    if qty > left:
        raise HTTPException(status_code=400, detail=f"Only {left} of this sale can still be refunded.")

    before = db.query(Sale).filter(Sale.refund_of == sale.id, Sale.shop_id == sale.shop_id).all()
    total_left = _d(sale.total_amount) + sum((_d(r.total_amount) for r in before), ZERO)
    profit_left = None if sale.profit is None else _d(sale.profit) + sum((_d(r.profit) for r in before), ZERO)
    if qty == left:   # the last of it: exactly what remains, cents included
        total, profit = total_left, profit_left
    else:
        total = _d(sale.unit_price) * qty
        profit = None if sale.profit is None else _d(_d(sale.profit) * qty / sale.quantity)

    debt = _debt_of(db, sale, lock)
    if debt:
        owed, paid = _d(debt.amount_owed), _d(debt.amount_paid)
    else:
        owed = total_left
        if sale.amount_paid is None:
            paid = ZERO if sale.payment_method == "debt" else _d(sale.total_amount)
        else:
            paid = min(_d(sale.amount_paid), _d(sale.total_amount))   # cash handed over includes the change
        paid += sum((_d(r.amount_paid) for r in before), ZERO)        # negative: already given back
    back = min(max(ZERO, paid - max(ZERO, owed - total)), total)
    return Plan(qty, total, profit, back, debt, debt is None and sale.payment_method == "debt")


def _put_back(sale: Sale, qty: int, token: str) -> tuple[bool, dict | None, object]:
    """Goods back into stock. A car still carrying its buyer's reservation is
    free again; that reservation is returned, for the refund to keep.
    Returns (done, reservation, undo)."""
    product = get_product(sale.product_id, token)
    if not product:   # deleted since: nothing to add to
        return False, None, None
    attributes = released = None
    a = attrs_of(product)
    if a.get("sale_status") == "pending" and (
            (product.get("quantity") or 0) <= 0 or a.get("buyer_customer_id") == sale.customer_id):
        released = {"buyer_name": a.get("buyer_name") or "", "plate_no": a.get("plate_no") or "", "deposits": car_deposits(a)}
        attributes = json.dumps({k: v for k, v in a.items() if k not in PENDING_KEYS}, ensure_ascii=False)
    before = product.get("quantity") or 0
    if not restock(sale.product_id, before + qty, attributes, token):
        raise HTTPException(status_code=503, detail="Could not put the items back in stock. Nothing was refunded.")
    undo = lambda: restock(sale.product_id, before, product.get("attributes") if attributes is not None else None, token)
    return True, released, undo


def refund_sale(db: Session, user: dict, token: str, sale: Sale, *, quantity: int | None, reason: str,
                note: str | None = None, payment_method: str | None = None) -> dict:
    """Records the refund. `sale` must be locked (SELECT … FOR UPDATE)."""
    p = plan(db, sale, quantity, lock=True)
    restocked, released, undo = _put_back(sale, p.quantity, token)
    try:
        if p.money_back > 0:
            method = payment_method or (sale.payment_method if sale.payment_method not in (None, "debt") else "cash")
        else:
            method = "debt" if p.debt or p.debt_unknown else sale.payment_method
        row = Sale(
            shop_id=sale.shop_id, product_id=sale.product_id, product_name=sale.product_name,
            customer_id=sale.customer_id, quantity=-p.quantity, unit_price=sale.unit_price,
            cost_at_sale=sale.cost_at_sale, total_amount=-p.total, profit=None if p.profit is None else -p.profit,
            notes=(note or "").strip() or None, payment_method=method, amount_paid=-p.money_back,
            refund_of=sale.id, refund_reason=reason, refunded_quantity=0,
            refunded_by=(user.get("name") or user.get("email") or "")[:150] or None,
            released=released,
        )
        db.add(row)
        sale.refunded_quantity = (sale.refunded_quantity or 0) + p.quantity
        if p.debt:
            p.debt.amount_owed = max(ZERO, _d(p.debt.amount_owed) - p.total)
            p.debt.amount_paid = max(ZERO, _d(p.debt.amount_paid) - p.money_back)
            p.debt.is_paid = p.debt.amount_paid >= p.debt.amount_owed
        db.flush()
        emit(db, user, "sale.refunded", {
            "id": row.id, "refund_of": sale.id, "product_name": sale.product_name, "quantity": p.quantity,
            "total_amount": float(p.total), "refunded_quantity": sale.refunded_quantity})
        if p.debt:
            from app.api.routes.debts import _live as live_debt
            emit(db, user, "debt.updated", live_debt(p.debt))
        db.commit()
    except Exception:
        db.rollback()
        if undo:
            undo()
        raise
    db.refresh(row)
    db.refresh(sale)
    return {"refund": row, "sale": sale, "money_back": float(p.money_back),
            "debt_unknown": p.debt_unknown, "restocked": restocked}


def locked(db: Session, shop_id: str, sale_id: str) -> Sale | None:
    """The sale, held so two refunds (or an edit) can't run at once."""
    return (db.query(Sale).filter(Sale.id == sale_id, Sale.shop_id == shop_id)
            .populate_existing().with_for_update().first())


def refund_receipt_sales(db: Session, user: dict, token: str, shop_id: str, sale_ids: list[str], note: str | None) -> None:
    """RRA signed the refund of a whole receipt: its sales are refunded here
    too. Never undoes the receipt: a sale that fails is logged, and can still
    be refunded by hand."""
    for sid in sale_ids:
        try:
            sale = locked(db, shop_id, sid)
            if sale and left_to_refund(sale) > 0:
                refund_sale(db, user, token, sale, quantity=None, reason="other", note=note)
            else:
                db.rollback()
        except Exception as e:
            db.rollback()
            log.error("Refund of sale %s after its RRA refund failed: %s", sid, e)
