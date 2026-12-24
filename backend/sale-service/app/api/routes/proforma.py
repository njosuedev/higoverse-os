import json
from datetime import date, datetime, timezone

from sqlalchemy import or_
from fastapi import APIRouter, Depends, HTTPException, Header
from sqlalchemy.orm import Session

from app.api.routes.rentals import refuse_if_rented
from app.db.database import get_db
from app.models.debt import Debt
from app.models.proforma import Proforma
from app.models.sale import Sale
import uuid

from app.schemas.proforma import BuyerChange, ProformaCreate, ProformaUpdate, ProformaSell, DepositIn, DepositRefundable
from app.core.security import get_current_user
from app.core.product_client import get_product, update_product_stock
from app.core.events import emit
from app.core import master_data
from app.core import doc_code
from app.core import car_booking
from app.ebm import service as ebm
from app.api.routes.sales import _live as _live_sale
from app.api.routes.debts import _live as _live_debt

router = APIRouter(prefix="/proforma", tags=["Proforma"])

# A proforma lists the vehicles and the customer's details. It is pending as
# soon as it's made (no approval step): for a car company that means the
# customer paid a first deposit and its cars are booked for them
# (core/car_booking.py). Once the customer pays the rest, it becomes sales
# (sold). The status is stored as "approved" (its name before), shown as
# "Pending"; "draft" and "sent" remain only on proformas made before.
# Owner, admin or manager: may remove a deposit recorded by mistake.
APPROVER_ROLES = {"owner", "admin", "manager"}

# Made before proformas went straight to pending: put on pending by /approve.
_APPROVABLE = {"draft", "sent"}
# Pending ("accepted" is an older name).
_APPROVED = {"approved", "accepted"}

# What a pending car proforma can't change: its cars are booked for this
# customer at these prices.
_BOOKED_KEYS = {"customer_id", "lines", "subtotal", "tax_rate", "tax_amount", "grand_total", "currency"}

NEED_DEPOSIT = "Record the customer's first deposit: a proforma puts its cars on pending."

# What changes the proforma's content (its customer, vehicle and bank
# details are then copied in again).
_CONTENT_KEYS = {
    "customer_id", "customer", "customer_phone", "customer_address", "customer_id_no",
    "customer_tin", "customer_email", "customer_country", "customer_company",
    "lines", "subtotal", "tax_rate", "tax_amount", "grand_total", "currency",
    "payment_method", "bank_details", "terms", "valid_until",
}


NEED_BANK = "Add the company's bank account and holder name in Settings before making a proforma."


def _require_bank(user: dict, bank_details: str | None) -> None:
    """Car companies always tell the customer where to pay."""
    if user.get("layout") == "car" and not (bank_details or "").strip():
        raise HTTPException(status_code=400, detail=NEED_BANK)


def _sync(data: dict, user: dict, token: str) -> dict:
    """Copies the customer, vehicle and bank details in from where they live
    (Customers, Vehicles, Settings): a proforma can't change them, whatever a
    screen sends. Car companies must pick each of them; other businesses may
    still type a walk-in customer or an item."""
    car = user.get("layout") == "car"
    data = dict(data)

    if data.get("customer_id"):
        data.update(master_data.customer_fields(data["customer_id"], token))
    elif car:
        raise HTTPException(status_code=400, detail="Pick the customer from Customers.")

    lines = []
    for line in data.get("lines") or []:
        if line.get("product_id") and car:
            lines.append(master_data.vehicle_line(line, token))
        elif car:
            raise HTTPException(status_code=400, detail="Pick each vehicle from stock.")
        else:
            lines.append(line)
    data["lines"] = lines

    accounts = master_data.bank_accounts(token)
    if accounts:
        wanted = data.get("bank_account_ids") or [a["id"] for a in accounts if a.get("is_default")][:1]
        chosen = [a for a in accounts if a.get("id") in wanted]
        if not chosen:
            raise HTTPException(status_code=400, detail="Pick at least one of the company's bank accounts.")
        data["bank_account_ids"] = [a["id"] for a in chosen]
        data["bank_details"] = master_data.bank_text(chosen)
    elif car:
        raise HTTPException(status_code=400, detail=NEED_BANK)
    return data


_SYNCED = ("customer", "customer_phone", "customer_email", "customer_address", "customer_id_no",
           "customer_tin", "customer_company", "customer_country", "lines", "bank_details", "bank_account_ids")


def _apply_sync(p: Proforma, user: dict, token: str) -> None:
    current = {c.name: getattr(p, c.name) for c in Proforma.__table__.columns}
    synced = _sync(current, user, token)
    for k in _SYNCED:
        if synced.get(k) != current.get(k):
            setattr(p, k, synced.get(k))


def _is_approver(user: dict) -> bool:
    return user.get("role") in APPROVER_ROLES


def _get_or_404(db: Session, proforma_id: str, shop_id: str) -> Proforma:
    p = db.query(Proforma).filter(Proforma.id == proforma_id, Proforma.shop_id == shop_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Proforma not found")
    return p


def _num(v) -> float:
    return float(v) if v is not None else 0.0


def _fmt(p: Proforma) -> dict:
    return {
        "id": p.id,
        "invoice_no": p.invoice_no,
        "date": p.date,
        "valid_until": p.valid_until,
        "salesperson": p.salesperson or "",
        "customer_id": p.customer_id,
        "customer": p.customer or "",
        "customer_phone": p.customer_phone or "",
        "customer_address": p.customer_address or "",
        "customer_id_no": p.customer_id_no or "",
        "customer_tin": p.customer_tin or "",
        "customer_email": p.customer_email or "",
        "customer_country": p.customer_country or "",
        "customer_company": p.customer_company or "",
        "notes": p.notes or "",
        "lines": p.lines or [],
        "subtotal": _num(p.subtotal),
        "tax_rate": _num(p.tax_rate),
        "tax_amount": _num(p.tax_amount),
        "grand_total": _num(p.grand_total),
        "currency": p.currency,
        "payment_method": p.payment_method or "",
        "bank_details": p.bank_details or "",
        "bank_account_ids": p.bank_account_ids or [],
        "deposit_amount": _num(p.deposit_amount),
        "deposits": p.deposits or [],
        "terms": p.terms or "",
        "status": p.status,
        "approved_by": p.approved_by or "",
        "approved_at": p.approved_at.isoformat() if p.approved_at else None,
        "sold_at": p.sold_at.isoformat() if p.sold_at else None,
        "sale_ids": p.sale_ids or [],
        "created_at": p.created_at.isoformat() if p.created_at else None,
        "updated_at": p.updated_at.isoformat() if p.updated_at else None,
        # For the printed proforma's QR (only the Higoverse app can read it).
        "doc_code": doc_code.make("P", p.shop_id, p.id),
    }


def _norm(key: str, v):
    """A value in a form that compares equal however it was stored (numbers
    come back from the database as Decimal, lines' prices as text)."""
    if key == "lines":
        out = []
        for l in v or []:
            d = {k: x for k, x in dict(l).items() if x not in (None, "")}
            for k in ("qty", "unit_price"):
                d[k] = float(d.get(k) or 0)
            out.append(d)
        return out
    if key in ("subtotal", "tax_rate", "tax_amount", "grand_total", "deposit_amount"):
        return float(v or 0)
    return v or None


def _live(p: Proforma) -> dict:
    """A proforma as the apps' notifications receive it."""
    return {"id": p.id, "invoice_no": p.invoice_no, "customer": p.customer or "",
            "grand_total": _num(p.grand_total), "status": p.status}


def _deposit_entry(d: DepositIn, user: dict) -> dict:
    return {
        "id": uuid.uuid4().hex[:10],
        "amount": float(d.amount),
        "method": d.method,
        "date": d.date,
        "reference": d.reference,
        "by": user.get("name") or user.get("email") or "",
        "at": datetime.now(timezone.utc).isoformat(),
        **({} if d.refundable is None else {"refundable": d.refundable}),
    }


def _paid_so_far(p: Proforma) -> float:
    if not p.deposits:
        # Made before deposits were itemised: only the amount was kept.
        return round(_num(p.deposit_amount), 2)
    return round(sum(float(x.get("amount") or 0) for x in p.deposits), 2)


def _token(authorization: str | None) -> str:
    return authorization.replace("Bearer ", "") if authorization else ""


def _is_car(user: dict) -> bool:
    return user.get("layout") == "car"


def _itemise(p: Proforma, user: dict) -> None:
    """Made before deposits were itemised: keep its amount as one cash
    deposit (as create does for older apps) rather than lose it."""
    if p.deposits or _num(p.deposit_amount) <= 0:
        return
    today = date.today().isoformat()
    try:
        on = min(date.fromisoformat(str(p.date)[:10]).isoformat(), today)
    except ValueError:
        on = today
    legacy = DepositIn(amount=p.deposit_amount, method="cash", date=on)
    p.deposits = [{**_deposit_entry(legacy, user), "by": "", "at": ""}]


def _make_pending(p: Proforma, user: dict) -> None:
    """Checks a proforma is complete and marks it pending. A car company's
    also needs a deposit; its cars are booked by the caller."""
    if not (p.customer or "").strip():
        raise HTTPException(status_code=400, detail="Add the customer's name.")
    if not p.lines:
        raise HTTPException(status_code=400, detail="Add at least one vehicle or item.")
    _require_bank(user, p.bank_details)
    if _is_car(user) and _paid_so_far(p) <= 0:
        raise HTTPException(status_code=400, detail=NEED_DEPOSIT)
    p.status = "approved"
    p.approved_by = None
    p.approved_at = datetime.now(timezone.utc)


@router.get("")
def list_proforma(
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    search: str | None = None,
    status: str | None = None,
    page: int = 1,
    limit: int = 100,
):
    if not user["shop_id"]:
        return {"success": True, "data": {"items": [], "total": 0, "page": page, "limit": limit}}

    q = db.query(Proforma).filter(Proforma.shop_id == user["shop_id"])
    if status:
        q = q.filter(Proforma.status.in_(_APPROVED if status == "approved" else {status}))
    if search:
        like = f"%{search}%"
        q = q.filter(or_(
            Proforma.invoice_no.ilike(like),
            Proforma.customer.ilike(like),
            Proforma.customer_phone.ilike(like),
            Proforma.status.ilike(like),
        ))
    q = q.order_by(Proforma.created_at.desc())

    total = q.count()
    items = q.offset((page - 1) * limit).limit(limit).all()

    return {
        "success": True,
        "data": {
            "items": [_fmt(p) for p in items],
            "total": total,
            "page": page,
            "limit": limit,
        },
    }


@router.post("")
def create_proforma(
    payload: ProformaCreate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    authorization: str = Header(None),
):
    if not user["shop_id"]:
        raise HTTPException(status_code=400, detail="You need a shop before creating proformas")

    data = _sync(payload.model_dump(mode="json"), user, _token(authorization))
    given = payload.deposits or []
    if not given and payload.deposit_amount and payload.deposit_amount > 0:
        # An older app sends only an amount: keep it as one cash deposit.
        given = [DepositIn(amount=payload.deposit_amount, method="cash", date=min(payload.date, date.today().isoformat()))]
    deposits = [_deposit_entry(d, user) for d in given]
    total = float(data.get("grand_total") or 0)
    if sum(d["amount"] for d in deposits) > total + 0.005:
        raise HTTPException(status_code=400, detail="The deposits can't be more than the proforma's total.")
    data["deposits"] = deposits
    data["deposit_amount"] = round(sum(d["amount"] for d in deposits), 2)
    data.pop("status", None)
    proforma = Proforma(shop_id=user["shop_id"], **data)
    # Pending as soon as it's made: no approval step.
    _make_pending(proforma, user)
    db.add(proforma)
    db.flush()
    token = _token(authorization)
    booked = car_booking.book(proforma, deposits, token) if _is_car(user) else []
    try:
        emit(db, user, "proforma.created", _live(proforma))
        db.commit()
    except Exception:
        db.rollback()
        car_booking.undo(booked, token)
        raise
    db.refresh(proforma)
    return {"success": True, "message": "Proforma created", "data": _fmt(proforma)}


@router.get("/{proforma_id}")
def get_proforma(
    proforma_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    return {"success": True, "data": _fmt(_get_or_404(db, proforma_id, user["shop_id"]))}


@router.put("/{proforma_id}")
def update_proforma(
    proforma_id: str,
    payload: ProformaUpdate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    authorization: str = Header(None),
):
    proforma = _get_or_404(db, proforma_id, user["shop_id"])
    if proforma.status == "sold":
        raise HTTPException(status_code=409, detail="This proforma is already sold and can't be changed.")

    updates = payload.model_dump(exclude_unset=True, mode="json")
    status = updates.pop("status", None)
    # Deposits are recorded with POST /{id}/deposits; their total follows them.
    updates.pop("deposit_amount", None)

    changed = {k for k, v in updates.items() if _norm(k, getattr(proforma, k)) != _norm(k, v)}
    # A pending car proforma's cars are booked for its customer at its
    # prices: a change there moves the booking (core/car_booking.rebook).
    rebook = _is_car(user) and proforma.status in _APPROVED and bool(changed & _BOOKED_KEYS)
    old_lines = [dict(l) for l in (proforma.lines or [])]
    old_customer_id = proforma.customer_id
    for key, value in updates.items():
        setattr(proforma, key, value)

    # "draft" (or an older app's "accepted") no longer applies: a proforma
    # is pending until it's sold; only "expired" can be set by hand.
    if status == "expired":
        proforma.status = status

    # Carries the current customer, vehicle and bank details after a change.
    if proforma.status in _APPROVABLE or changed & _CONTENT_KEYS:
        _apply_sync(proforma, user, _token(authorization))

    token = _token(authorization)
    booked = []
    if rebook:
        if _paid_so_far(proforma) > float(proforma.grand_total or 0) + 0.005:
            db.rollback()
            raise HTTPException(status_code=400, detail="The deposits already paid are more than the new total.")
        try:
            booked = car_booking.rebook(proforma, old_lines, old_customer_id, token)
        except Exception:
            db.rollback()
            raise
    try:
        db.commit()
    except Exception:
        db.rollback()
        car_booking.undo(booked, token)
        raise
    db.refresh(proforma)
    return {"success": True, "message": "Proforma updated", "data": _fmt(proforma)}


@router.post("/booked-cars/{product_id}/buyer")
def change_booked_car_buyer(
    product_id: str,
    payload: BuyerChange,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    authorization: str = Header(None),
):
    """Gives a booked car to another saved customer: the car and the pending
    proforma it was booked with change together, deposits included."""
    if not user["shop_id"] or not _is_car(user):
        raise HTTPException(status_code=403, detail="Only car companies book vehicles.")
    token = _token(authorization)
    product = get_product(product_id, token)
    if not product:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    a = car_booking.attrs_of(product)
    if (product.get("quantity") or 0) <= 0 or a.get("sale_status") != "pending":
        raise HTTPException(status_code=409, detail="This vehicle is not booked any more.")
    holder = a.get("buyer_customer_id") or ""
    if payload.from_customer_id is not None and payload.from_customer_id != holder:
        raise HTTPException(status_code=409, detail="This booking was changed meanwhile. Refresh and try again.")
    customer = master_data.customer_fields(payload.customer_id, token)
    # The same customer, whose record was changed since (renamed, say): the
    # booking takes the details they have now.
    same = payload.customer_id == holder
    if same and all((a.get(k) or "").strip() == customer[f].strip() for k, f in (
            ("buyer_name", "customer"), ("buyer_phone", "customer_phone"), ("buyer_id_no", "customer_id_no"))):
        raise HTTPException(status_code=400, detail="This customer already has the booking.")
    if not all(customer[k].strip() for k in ("customer", "customer_phone", "customer_id_no")):
        raise HTTPException(status_code=400, detail="The new customer needs a name, a phone number and an ID number.")

    # The pending proformas of the buyer so far that hold this car.
    held = [
        p for p in db.query(Proforma).filter(
            Proforma.shop_id == user["shop_id"], Proforma.status.in_(_APPROVED)).with_for_update().all()
        if any(l.get("product_id") == product_id for l in p.lines or [])
        and (p.id == a.get("proforma_id") or (holder and p.customer_id == holder))
    ]
    for p in held:
        # Its other cars and their share of the deposits are the old buyer's.
        if not same and any(l.get("product_id") != product_id for l in p.lines or []):
            raise HTTPException(status_code=409, detail=(
                f"This vehicle is on proforma {p.invoice_no} with other vehicles. "
                "Take it off that proforma first, then book it for the new customer."))
        p.customer_id = payload.customer_id
        for k, v in customer.items():
            setattr(p, k, v)

    changed = car_booking.change_buyer(product, payload.customer_id, customer, date.today().isoformat(), token)
    try:
        db.commit()
    except Exception:
        db.rollback()
        car_booking.undo(changed, token)
        raise
    return {"success": True, "message": "Buyer changed", "data": {
        "attributes": changed[0][2], "proformas": [p.invoice_no for p in held]}}


@router.post("/{proforma_id}/deposits")
def add_deposit(
    proforma_id: str,
    payload: DepositIn,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    authorization: str = Header(None),
):
    """A deposit or booking payment received on this proforma. It doesn't
    change the proforma's content, so an approved one stays approved."""
    proforma = _get_or_404(db, proforma_id, user["shop_id"])
    if proforma.status == "sold":
        raise HTTPException(status_code=409, detail="This proforma is already sold: record payments on the sale.")
    _itemise(proforma, user)
    balance = round(_num(proforma.grand_total) - _paid_so_far(proforma), 2)
    if float(payload.amount) > balance + 0.005:
        raise HTTPException(status_code=400, detail=f"The deposit can't be more than the balance due ({balance:,.0f}).")
    entry = _deposit_entry(payload, user)
    proforma.deposits = [*(proforma.deposits or []), entry]
    proforma.deposit_amount = _paid_so_far(proforma)
    token = _token(authorization)
    # A pending car proforma's deposits are paid on its cars too.
    booked = car_booking.book(proforma, [entry], token) if _is_car(user) and proforma.status in _APPROVED else []
    emit(db, user, "proforma.deposit", {**_live(proforma), "amount": entry["amount"], "method": entry["method"]})
    try:
        db.commit()
    except Exception:
        db.rollback()
        car_booking.undo(booked, token)
        raise
    db.refresh(proforma)
    return {"success": True, "message": "Deposit recorded", "data": _fmt(proforma)}


@router.put("/{proforma_id}/deposits/{deposit_id}")
def set_deposit_refundable(
    proforma_id: str,
    deposit_id: str,
    payload: DepositRefundable,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    authorization: str = Header(None),
):
    """Marks a recorded deposit refundable or not, on the proforma and on
    the cars it was paid on. Its amount, date and method don't change."""
    proforma = _get_or_404(db, proforma_id, user["shop_id"])
    if proforma.status == "sold":
        raise HTTPException(status_code=409, detail="This proforma is already sold.")
    if not any(d.get("id") == deposit_id for d in proforma.deposits or []):
        raise HTTPException(status_code=404, detail="Deposit not found")
    proforma.deposits = [
        {**d, "refundable": payload.refundable} if d.get("id") == deposit_id else d for d in proforma.deposits]
    token = _token(authorization)
    changed = (car_booking.mark_refundable(proforma, deposit_id, payload.refundable, token)
               if _is_car(user) and proforma.status in _APPROVED else [])
    try:
        db.commit()
    except Exception:
        db.rollback()
        car_booking.undo(changed, token)
        raise
    db.refresh(proforma)
    return {"success": True, "message": "Deposit updated", "data": _fmt(proforma)}


@router.delete("/{proforma_id}/deposits/{deposit_id}")
def remove_deposit(
    proforma_id: str,
    deposit_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    authorization: str = Header(None),
):
    """Corrects a deposit recorded by mistake (owner, admin or manager)."""
    if not _is_approver(user):
        raise HTTPException(status_code=403, detail="Only the owner or a manager can remove a deposit.")
    proforma = _get_or_404(db, proforma_id, user["shop_id"])
    if proforma.status == "sold":
        raise HTTPException(status_code=409, detail="This proforma is already sold.")
    kept = [d for d in (proforma.deposits or []) if d.get("id") != deposit_id]
    if len(kept) == len(proforma.deposits or []):
        raise HTTPException(status_code=404, detail="Deposit not found")
    if _is_car(user) and proforma.status in _APPROVED and not kept:
        raise HTTPException(status_code=400, detail="A pending proforma keeps at least one deposit: record the right one first.")
    proforma.deposits = kept
    proforma.deposit_amount = _paid_so_far(proforma)
    if _is_car(user) and proforma.status in _APPROVED:
        car_booking.drop_deposit(proforma, deposit_id, _token(authorization))
    db.commit()
    db.refresh(proforma)
    return {"success": True, "message": "Deposit removed", "data": _fmt(proforma)}


@router.post("/{proforma_id}/approve")
def approve_proforma(
    proforma_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    authorization: str = Header(None),
):
    """Puts a proforma made before (still a draft) on pending, as new ones
    are when made: a car company's needs a deposit and books its cars."""
    proforma = _get_or_404(db, proforma_id, user["shop_id"])
    if proforma.status not in _APPROVABLE:
        raise HTTPException(status_code=409, detail=f"A {proforma.status} proforma can't be put on pending.")
    token = _token(authorization)
    _apply_sync(proforma, user, token)
    _itemise(proforma, user)
    _make_pending(proforma, user)
    booked = car_booking.book(proforma, proforma.deposits or [], token) if _is_car(user) else []
    try:
        emit(db, user, "proforma.approved", _live(proforma))
        db.commit()
    except Exception:
        db.rollback()
        car_booking.undo(booked, token)
        raise
    db.refresh(proforma)
    return {"success": True, "message": "Proforma pending", "data": _fmt(proforma)}


@router.post("/{proforma_id}/sell")
def sell_proforma(
    proforma_id: str,
    payload: ProformaSell,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    authorization: str = Header(None),
):
    """The customer decided to buy: record one sale per line, take the
    vehicles out of stock, and mark the proforma sold."""
    proforma = _get_or_404(db, proforma_id, user["shop_id"])
    if proforma.status == "sold":
        raise HTTPException(status_code=409, detail="This proforma is already sold.")
    # RRA EBM on: the sale is signed below, so RRA's VSDC must be able to.
    ebm_on = ebm.guard_sale(db, user["shop_id"]) is not None
    if proforma.status not in _APPROVED:
        raise HTTPException(status_code=409, detail="Put the proforma on pending before recording the sale.")

    customer_id = (payload.customer_id or proforma.customer_id or "").strip() or None
    if user.get("layout") == "car" and not customer_id:
        raise HTTPException(status_code=400, detail="Choose the customer buying this car.")

    lines = proforma.lines or []
    if not lines:
        raise HTTPException(status_code=400, detail="This proforma has nothing to sell.")
    typed = [l.get("product_name") or "?" for l in lines if not l.get("product_id")]
    if typed:
        raise HTTPException(
            status_code=400,
            detail="Pick these from stock before selling: " + ", ".join(typed),
        )

    token = _token(authorization)

    # Check every line first, so nothing is taken out of stock unless all of
    # it can be sold.
    wanted: dict[str, int] = {}
    for l in lines:
        qty = int(round(float(l.get("qty") or 0)))
        if qty <= 0:
            raise HTTPException(status_code=400, detail=f"Quantity for {l.get('product_name')} must be at least 1.")
        wanted[l["product_id"]] = wanted.get(l["product_id"], 0) + qty
    products: dict[str, dict] = {}
    for pid, qty in wanted.items():
        product = get_product(pid, token)
        if not product:
            raise HTTPException(status_code=404, detail="A vehicle on this proforma is no longer in stock.")
        if product["quantity"] < qty:
            raise HTTPException(
                status_code=400,
                detail=f"{product.get('name')} is no longer in stock (available: {product['quantity']}).",
            )
        # A car booked (pending) for another buyer isn't for sale to this one.
        try:
            attrs = json.loads(product.get("attributes") or "{}")
        except (TypeError, ValueError):
            attrs = {}
        if attrs.get("sale_status") == "pending" and attrs.get("buyer_customer_id") != customer_id:
            who = attrs.get("buyer_name") or "another customer"
            raise HTTPException(status_code=409, detail=f"{product.get('name')} is booked for {who}.")
        # A rented car is for sale only once its rental period is over.
        refuse_if_rented(db, user["shop_id"], pid)
        products[pid] = product

    # A car company's deposits are on its cars (the proforma's, plus any paid
    # on the Vehicles page): read before the cars leave stock.
    paid_on_cars = car_booking.paid_on_cars(proforma, token) if _is_car(user) else None

    # Take everything out of stock; put it back if any update fails.
    done: list[str] = []
    for pid, qty in wanted.items():
        if not update_product_stock(pid, products[pid]["quantity"] - qty, products[pid], token):
            for back in done:
                update_product_stock(back, products[back]["quantity"], products[back], token)
            raise HTTPException(status_code=503, detail="Could not update stock. Nothing was sold.")
        done.append(pid)

    grand_total = sum(float(l.get("unit_price") or 0) * int(round(float(l.get("qty") or 0))) for l in lines)
    on_credit = payload.payment_method == "debt"
    deposited = min(paid_on_cars if paid_on_cars is not None else _paid_so_far(proforma), grand_total)
    # What the customer pays now comes on top of the deposits already paid;
    # the rest (if any) is owed.
    if payload.amount_paid is not None:
        paid_now = min(deposited + float(payload.amount_paid), grand_total)
    else:
        paid_now = deposited if on_credit else grand_total
    track_paid = payload.amount_paid is not None or on_credit or deposited > 0
    left = paid_now
    note = f"Proforma {proforma.invoice_no}" + (f" · deposit {deposited:,.0f} paid before" if deposited else "")

    sales: list[Sale] = []
    for l in lines:
        product = products[l["product_id"]]
        qty = int(round(float(l.get("qty") or 0)))
        price = float(l.get("unit_price") or 0)
        cost = float(product.get("cost_price") or 0)
        total = price * qty
        paid = None
        if track_paid:
            paid = min(total, left)
            left -= paid
        sale = Sale(
            shop_id=user["shop_id"],
            product_id=l["product_id"],
            product_name=product.get("name"),
            customer_id=customer_id,
            quantity=qty,
            unit_price=price,
            cost_at_sale=cost,
            total_amount=total,
            profit=(price - cost) * qty,
            notes=note,
            payment_method=payload.payment_method,
            amount_paid=paid,
        )
        db.add(sale)
        sales.append(sale)
    db.flush()
    for sale in sales:
        emit(db, user, "sale.created", _live_sale(sale))

    # Not paid in full: the balance is owed, like a sale recorded on credit.
    if paid_now < grand_total:
        debt = Debt(
            shop_id=user["shop_id"],
            sale_id=sales[0].id,
            debtor_name=proforma.customer or "Customer",
            phone=proforma.customer_phone or None,
            amount_owed=grand_total,
            amount_paid=paid_now,
            notes=note,
            is_paid=False,
        )
        db.add(debt)
        db.flush()
        emit(db, user, "debt.created", _live_debt(debt))

    proforma.status = "sold"
    proforma.sold_at = datetime.now(timezone.utc)
    proforma.sale_ids = [s.id for s in sales]
    if customer_id:
        proforma.customer_id = customer_id
    emit(db, user, "proforma.sold", _live(proforma))
    db.commit()
    db.refresh(proforma)
    out = {"success": True, "message": "Sale recorded", "data": _fmt(proforma)}
    # One RRA receipt for the whole proforma.
    if ebm_on:
        out["ebm"] = ebm.sign_new_sales(db, user, (authorization or "").replace("Bearer ", ""), [s.id for s in sales])
    return out


@router.delete("/{proforma_id}")
def delete_proforma(
    proforma_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    proforma = _get_or_404(db, proforma_id, user["shop_id"])
    if proforma.status == "sold":
        raise HTTPException(status_code=409, detail="A sold proforma is kept with its sales and can't be deleted.")
    db.delete(proforma)
    db.commit()
    return {"success": True, "message": "Proforma deleted"}
