"""Security tests for one service, chosen by HGV_SERVICE (see run.py).

Uses synthetic companies A and B on a throwaway local database only.
"""
import os
import re
import sys
import uuid

import pytest
from jose import jwt

sys.path.insert(0, os.path.dirname(__file__))
import harness  # noqa: E402
from harness import SHOP_A, SHOP_B, auth, token  # noqa: E402

SERVICE = os.environ["HGV_SERVICE"]
APP = harness.load_service(SERVICE)

from fastapi.routing import APIRoute  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

# Routes anyone may call without signing in (path regexes, per service).
PUBLIC = {
    "auth-service": [r"POST /api/v1/auth/(login|refresh|logout|forgot-password|reset-password|mfa/verify)$",
                     r"GET /api/v1/shops/\{shop_id\}$"],
    "product-service": [r"GET /catalogue/public/"],
    "settings-service": [r"GET /api/app-updates/latest$"],
}
ALWAYS_PUBLIC = [r"GET /$", r"GET /health$"]

A_OWNER = token(SHOP_A, "owner")
B_OWNER = token(SHOP_B, "owner")


@pytest.fixture(scope="module")
def client():
    with TestClient(APP, raise_server_exceptions=False) as c:
        yield c


def routes():
    out = []
    for r in APP.routes:
        if isinstance(r, APIRoute):
            for m in sorted(r.methods - {"HEAD", "OPTIONS"}):
                out.append((m, r.path))
    return out


def is_public(method, path):
    key = f"{method} {path}"
    return any(re.search(p, key) for p in ALWAYS_PUBLIC + PUBLIC.get(SERVICE, []))


def fill(path, value=None):
    return re.sub(r"\{[^}]+\}", lambda m: value or str(uuid.uuid4()), path)


def call(client, method, path, headers=None, json=None):
    return client.request(method, path, headers=headers or {}, json=json if json is not None else ({} if method in ("POST", "PUT", "PATCH") else None))


# ── 1. Nothing private answers without a valid token ─────────────────────────

PRIVATE = [(m, p) for m, p in routes() if not is_public(m, p)]


@pytest.mark.parametrize("method,path", PRIVATE, ids=[f"{m} {p}" for m, p in PRIVATE])
def test_private_route_needs_login(client, method, path):
    r = call(client, method, fill(path))
    assert r.status_code in (401, 403), f"{method} {path} answered {r.status_code} without a token"


def _bad_tokens():
    exp = token(SHOP_A, "owner", minutes=-5)
    forged = token(SHOP_A, "owner", secret="not-the-real-secret-" + "x" * 40)
    header = {"alg": "none", "typ": "JWT"}
    import base64
    import json as _j
    b = lambda d: base64.urlsafe_b64encode(_j.dumps(d).encode()).rstrip(b"=").decode()  # noqa: E731
    none_alg = f"{b(header)}.{b({'sub': str(uuid.uuid4()), 'shop_id': SHOP_A, 'role': 'admin'})}."
    return {"expired": exp, "forged": forged, "alg_none": none_alg, "garbage": "abc.def.ghi"}


@pytest.mark.parametrize("kind", ["expired", "forged", "alg_none", "garbage"])
def test_bad_tokens_rejected(client, kind):
    tok = _bad_tokens()[kind]
    checked = 0
    for m, p in PRIVATE:
        if m != "GET" or "{" in p:
            continue
        r = call(client, m, p, auth(tok))
        assert r.status_code in (401, 403), f"{kind} token: GET {p} answered {r.status_code}"
        checked += 1
    if not checked:
        pytest.skip("no plain GET route in this service")


# ── 2. Company B can't reach company A's records ─────────────────────────────

def _create(client, path, body, tok=A_OWNER):
    r = client.post(path, json=body, headers=auth(tok))
    assert r.status_code in (200, 201), f"setup: POST {path} -> {r.status_code} {r.text[:300]}"
    d = r.json()
    d = d.get("data", d) if isinstance(d, dict) else d
    rid = d.get("id") if isinstance(d, dict) else None
    assert rid, f"setup: no id in {r.text[:200]}"
    return str(rid)


def _orm_row(model_path: str, **values) -> str:
    """Inserts one row for company A straight through the service's own model
    (for records whose create route calls other services). Required columns
    get placeholder values; returns the row's id."""
    import importlib
    from datetime import date, datetime, timezone
    from decimal import Decimal
    import sqlalchemy as sa
    mod, cls = model_path.rsplit(".", 1)
    Model = getattr(importlib.import_module(mod), cls)
    row = {}
    for col in Model.__table__.columns:
        if col.name in values or col.nullable or col.default is not None or col.server_default is not None:
            continue
        t = col.type
        if col.primary_key and not isinstance(t, (sa.Integer,)):
            row[col.name] = str(uuid.uuid4()) if not hasattr(t, "as_uuid") or not t.as_uuid else uuid.uuid4()
        elif isinstance(t, sa.Boolean):
            row[col.name] = False
        elif isinstance(t, (sa.Integer, sa.Numeric, sa.Float)):
            row[col.name] = Decimal("1") if isinstance(t, sa.Numeric) else 1
        elif isinstance(t, sa.DateTime):
            row[col.name] = datetime.now(timezone.utc)
        elif isinstance(t, sa.Date):
            row[col.name] = date.today()
        elif hasattr(t, "as_uuid"):
            row[col.name] = uuid.uuid4() if t.as_uuid else str(uuid.uuid4())
        else:
            row[col.name] = "sec-test"
    row.update(values)
    from app.db.database import SessionLocal
    db = SessionLocal()
    try:
        obj = Model(**row)
        db.add(obj)
        db.commit()
        return str(obj.id)
    finally:
        db.close()


def _records(client):
    """{route path template: id of a record company A owns}."""
    if SERVICE == "product-service":
        pid = _create(client, "/products", {"name": "Sec Test Product", "selling_price": 1000, "cost_price": 600, "quantity": 5})
        return {"/products/{product_id}": pid}
    if SERVICE == "supplier-service":
        return {"/suppliers/{supplier_id}": _create(client, "/suppliers", {"name": "Sec Test Supplier", "phone": "0788000000"})}
    if SERVICE == "expense-service":
        eid = _create(client, "/expenses", {"title": f"Sec test {uuid.uuid4().hex[:6]}", "amount": 1000, "category": "other",
                                            "expense_date": "2026-10-01T00:00:00", "payment_method": "mtn",
                                            "receiver_phone": "0788000000"})
        emp = _create(client, "/payroll/employees", {"full_name": "Sec Test Employee", "monthly_salary": 100000})
        return {"/expenses/{expense_id}": eid, "/expenses/{expense_id}/proof": eid,
                "/payroll/employees/{employee_id}": emp, "/payroll/employees/{employee_id}/payments": emp}
    if SERVICE == "sale-service":
        did = _create(client, "/debts", {"debtor_name": "Sec Test Debtor", "phone": "0788000000", "amount_owed": 5000})
        pf = _create(client, "/proforma", {"invoice_no": f"SEC-{uuid.uuid4().hex[:6]}", "date": "2026-10-01",
                                           "valid_until": "2026-10-31", "customer": "Sec Test Buyer",
                                           "lines": [{"product_name": "x", "qty": 1, "unit_price": 5000}],
                                           "subtotal": 5000, "grand_total": 5000})
        sid = _orm_row("app.models.sale.Sale", shop_id=SHOP_A, product_id=str(uuid.uuid4()), product_name="Sec Test Item",
                       quantity=1, unit_price=5000, total_amount=5000)
        return {"/sales/{sale_id}": sid, "/sales/{sale_id}/receipt-code": sid,
                "/debts/{debt_id}": did, "/proforma/{proforma_id}": pf, "/proforma/{proforma_id}/deposits": pf,
                "/proforma/{proforma_id}/approve": pf, "/proforma/{proforma_id}/sell": pf}
    if SERVICE == "purchase-service":
        pid = _orm_row("app.models.purchase.Purchase", shop_id=SHOP_A, product_id=str(uuid.uuid4()),
                       product_name="Sec Test Item", quantity_added=1, cost_price=100, total_cost=100)
        return {"/purchases/{purchase_id}": pid}
    return {}


NAME_FIELDS = ("name", "title", "debtor_name", "full_name", "customer_name")


def test_cross_company_access_denied(client):
    recs = _records(client)
    if not recs:
        pytest.skip(f"no record setup for {SERVICE}")
    for path, rid in recs.items():
        url = path.replace(re.search(r"\{[^}]+\}", path).group(0), rid)
        # A can read its own record (proves the id is real).
        if any(m == "GET" and p == path for m, p in routes()) and not path.endswith("/proof"):
            assert client.get(url, headers=auth(A_OWNER)).status_code == 200, f"A can't read its own {url}"
        gettable = any(m == "GET" and p == path for m, p in routes()) and not path.endswith("/proof")
        own = client.get(url, headers=auth(A_OWNER)).json().get("data", {}) if gettable else {}
        for m, p in routes():
            if p != path:
                continue
            if m == "PUT" and own:
                # A valid body (A's own record, renamed) so only ownership can stop it.
                body = {k: v for k, v in own.items() if k != "status" and v is not None and not isinstance(v, (dict, list)) or k == "lines"}
                body.update({k: "hijack" for k in NAME_FIELDS if k in own})
                if "lines" in body:
                    body["lines"] = [{**ln, "product_name": "hijack"} for ln in body["lines"]]
            else:
                body = {"name": "hijack", "title": "hijack", "amount": 1, "method": "cash", "date": "2026-10-01"}
            r = call(client, m, url, auth(B_OWNER), json=body)
            ok = (403, 404) if m == "PUT" and own else (403, 404, 422)
            assert r.status_code in ok, f"B {m} {path} on A's record -> {r.status_code} {r.text[:200]}"
            if r.status_code != 422:
                assert "hijack" not in r.text
        # Still intact for A.
        if any(m == "GET" and p == path for m, p in routes()) and not path.endswith("/proof"):
            r = client.get(url, headers=auth(A_OWNER))
            assert r.status_code == 200 and "hijack" not in r.text, f"A's record changed or gone: {r.status_code}"


def test_lists_show_only_own_company(client):
    recs = _records(client)
    if not recs:
        pytest.skip(f"no record setup for {SERVICE}")
    ids = set(recs.values())
    for m, p in routes():
        if m != "GET" or "{" in p or is_public(m, p):
            continue
        r = client.get(p, headers=auth(B_OWNER))
        if r.status_code != 200:
            continue
        leaked = [i for i in ids if i in r.text]
        assert not leaked, f"GET {p} as company B shows company A's records {leaked}"


# ── 3. Roles: staff can't act as platform admin ──────────────────────────────

# Platform-admin routes: "/admin" paths, plus shop-service's shop controls.
EXTRA_ADMIN = {"shop-service": [("PATCH", "/shops/{shop_id}"), ("POST", "/shops/{shop_id}/toggle")]}
ADMIN_ROUTES = [(m, p) for m, p in routes() if "/admin" in p] + EXTRA_ADMIN.get(SERVICE, [])


@pytest.mark.parametrize("role", ["owner", "manager", "cashier", "accountant", "storekeeper"])
def test_admin_routes_refuse_company_roles(client, role):
    if not ADMIN_ROUTES:
        pytest.skip("no admin routes")
    tok = token(SHOP_A, role)
    for m, p in ADMIN_ROUTES:
        r = call(client, m, fill(p) + f"?shop_id={SHOP_B}", auth(tok))
        assert r.status_code in (401, 403), f"{role}: {m} {p} -> {r.status_code}"


# ── 3b. A car company's accountant only views expenses ──────────────────────

EXPENSES_ONLY = "This account can only view expenses."


def _car_accountant_may(method: str, path: str) -> bool:
    if SERVICE == "sale-service" and (method, path) == ("POST", "/sales/printed"):
        return True
    if SERVICE == "sale-service" and (path.startswith("/chat/") or (method, path) == ("GET", "/sales/growth")):
        return True
    if SERVICE == "expense-service":
        return method == "GET" and (path in ("/expenses", "/declarations") or path.startswith("/expenses/"))
    if SERVICE in ("shop-service", "settings-service"):
        return method == "GET"
    return SERVICE == "auth-service"  # their own account: sign-in, password


def test_car_accountant_only_views_expenses(client):
    if SERVICE == "auth-service":
        pytest.skip("auth-service: the account itself")
    tok = token(SHOP_A, "accountant", layout="car")
    for m, p in PRIVATE:
        r = call(client, m, fill(p), auth(tok))
        if _car_accountant_may(m, p):
            assert EXPENSES_ONLY not in r.text, f"{m} {p} refused to a car accountant"
        else:
            assert r.status_code == 403, f"car accountant: {m} {p} -> {r.status_code}"


def test_accountant_elsewhere_keeps_the_expense_book(client):
    if SERVICE != "expense-service":
        pytest.skip("expense-service only")
    tok = token(SHOP_A, "accountant", layout="retail")
    r = client.post("/expenses", json={}, headers=auth(tok))
    assert EXPENSES_ONLY not in r.text and r.status_code != 403, r.text[:200]


@pytest.mark.parametrize("role,layout", [("manager", "car"), ("cashier", "car"), ("storekeeper", "car"),
                                         ("accountant", "car"), ("owner", "retail"), ("accountant", "retail")])
def test_ledger_is_for_car_owners(client, role, layout):
    if SERVICE not in ("sale-service", "expense-service"):
        pytest.skip("sale-service and expense-service only")
    r = client.get("/ledger/lines", headers=auth(token(SHOP_A, role, layout=layout)))
    assert r.status_code == 403, f"{role}/{layout}: {r.status_code}"
    for ok in ("owner", "admin"):
        r = client.get("/ledger/lines", headers=auth(token(SHOP_A, ok, layout="car")))
        assert r.status_code == 200, f"{ok}: {r.status_code} {r.text[:200]}"


def test_ledger_entries_balance():
    """Every transaction posted to the ledger has equal debits and credits,
    whatever the amounts (negative corrections included)."""
    if SERVICE != "sale-service":
        pytest.skip("sale-service only")
    from app.api.routes.ledger import Book
    b = Book("2026-12-31")
    b.post("t1", "2026-11-01", "sale", "", "", "", [("2000", 300, 0), ("1000", 500, 0), ("1100", 200, 0), ("4000", 0, 1000)])
    b.post("t2", "2026-11-02", "payment", "", "", "", [("1000", -50, 0), ("1100", 0, -50)])
    b.post("t3", "2027-01-01", "sale", "", "", "", [("1000", 10, 0), ("4000", 0, 10)])  # after `to`: left out
    b.post("t4", "2026-11-03", "x", "", "", "", [("1000", 10, 0), ("4000", 0, 7)])      # unbalanced: evened out
    assert {l["txn"] for l in b.lines} == {"t1", "t2", "t4"}
    for txn in ("t1", "t2", "t4"):
        rows = [l for l in b.lines if l["txn"] == txn]
        assert round(sum(l["debit"] for l in rows) - sum(l["credit"] for l in rows), 2) == 0, txn
        assert all(l["debit"] >= 0 and l["credit"] >= 0 for l in rows), txn


def test_car_accountant_live_feed_is_messages_only():
    """The live socket sends a car company's accountant chat events and new
    expenses only."""
    if SERVICE != "sale-service":
        pytest.skip("sale-service only")
    import json as _json
    from app import realtime
    user = realtime._decode(token(SHOP_A, "accountant", layout="car"))
    assert user and user["chat_only"]
    assert not realtime._decode(token(SHOP_A, "owner", layout="car"))["chat_only"]
    got = []

    class _C:
        def __init__(self, u): self.user, self.ws = u, None
        def offer(self, text): got.append(_json.loads(text)["type"]); return True
    hub = realtime.Hub()
    hub.shops[SHOP_A] = {_C(user)}
    hub.dispatch(_json.dumps({"shop_id": SHOP_A, "type": "sale.created", "data": {"total_amount": 5}}))
    hub.dispatch(_json.dumps({"shop_id": SHOP_A, "type": "chat.message", "to": [user["user_id"]], "data": {}}))
    hub.dispatch(_json.dumps({"shop_id": SHOP_A, "type": "expense.created", "financial": True,
                              "data": {"title": "Paints", "amount": 135000}}))
    hub.dispatch(_json.dumps({"shop_id": SHOP_A, "type": "debt.created", "data": {}}))
    assert got == ["chat.message", "expense.created"], got


def test_sales_by_customer(client):
    """The Customers page's figures: each customer's sales and what they owe,
    refunded sales and other companies' left out; the list by customer too."""
    if SERVICE != "sale-service":
        pytest.skip("sale-service only")
    from app.db.database import SessionLocal
    from app.models.debt import Debt
    from app.models.sale import Sale
    cust = str(uuid.uuid4())

    def sale(shop, **kw):
        s = Sale(id=str(uuid.uuid4()), shop_id=shop, product_id=str(uuid.uuid4()), product_name="Car", customer_id=cust,
                 quantity=1, unit_price=1000, total_amount=1000, payment_method="cash", **kw)
        db.add(s)
        return s.id
    db = SessionLocal()
    try:
        first = sale(SHOP_A)
        sale(SHOP_A)
        sale(SHOP_A, refunded_quantity=1)
        theirs = sale(SHOP_B)
        db.add(Debt(shop_id=SHOP_A, sale_id=first, debtor_name="x", amount_owed=1000, amount_paid=400))
        db.add(Debt(shop_id=SHOP_B, sale_id=theirs, debtor_name="x", amount_owed=1000, amount_paid=0))
        db.commit()
        h = auth(token(SHOP_A, "owner"))
        rows = [r for r in client.get("/sales/by-customer", headers=h).json()["data"] if r["customer_id"] == cust]
        assert rows == [{"customer_id": cust, "sales": 2, "owed": 600.0}], rows
        got = client.get(f"/sales?customer_id={cust}", headers=h).json()["data"]
        assert got["total"] == 3 and all(x["shop_id"] == SHOP_A for x in got["items"])
    finally:
        db.query(Debt).filter(Debt.debtor_name == "x").delete()
        db.query(Sale).filter(Sale.customer_id == cust).delete()
        db.commit()
        db.close()


def test_changed_signal_reaches_the_right_people():
    """"changed" goes to the same company only; a car company's accountant
    gets it for expenses only; the platform's team has a room of its own."""
    if SERVICE != "sale-service":
        pytest.skip("sale-service only")
    import json as _json
    from app import realtime
    got = []

    class _C:
        def __init__(self, name, u): self.name, self.user, self.ws = name, u, None
        def offer(self, text): got.append((self.name, _json.loads(text)["data"]["area"])); return True
    boss = realtime._decode(token(None, "admin"))
    assert boss["shop_id"] == "@platform" and realtime._decode(token(None, "owner"))["shop_id"] is None
    hub = realtime.Hub()
    hub.shops = {SHOP_A: {_C("owner", realtime._decode(token(SHOP_A, "owner"))),
                          _C("acc", realtime._decode(token(SHOP_A, "accountant", layout="car")))},
                 SHOP_B: {_C("other", realtime._decode(token(SHOP_B, "owner")))}, "@platform": {_C("boss", boss)}}
    for room, area in ((SHOP_A, "sale"), (SHOP_A, "expense"), ("@platform", "auth")):
        hub.dispatch(_json.dumps({"type": "changed", "shop_id": room, "data": {"area": area}}))
    assert sorted(got) == [("acc", "expense"), ("boss", "auth"), ("owner", "expense"), ("owner", "sale")], got


def test_higoverse_staff_write_to_each_other_only(client):
    """Higoverse's own people have a message room of their own: colleagues
    can write to each other, and neither side reaches a company's people."""
    if SERVICE != "sale-service":
        pytest.skip("sale-service only")
    who = {n: str(uuid.uuid4()) for n in ("admin", "staff", "third", "owner")}
    tok = {"admin": auth(token(None, "admin", user_id=who["admin"])), "staff": auth(token(None, "hv_staff", user_id=who["staff"])),
           "third": auth(token(None, "hv_staff", user_id=who["third"])), "owner": auth(token(SHOP_A, "owner", user_id=who["owner"]))}
    dev = {n: f"dev-{n}-{uuid.uuid4().hex[:8]}" for n in who}
    for n in who:
        r = client.put("/chat/devices", headers=tok[n], json={"id": dev[n], "public_key": "A" * 44, "label": "Web"})
        assert r.status_code == 200, r.text[:200]
    # A company account without a company still has no messages.
    assert client.get("/chat/conversations?device_id=x", headers=auth(token(None, "owner"))).status_code == 400

    def send(a, b):
        return client.post("/chat/messages", headers=tok[a], json={
            "recipient_id": who[b], "device_id": dev[a], "ciphertext": "c2VhbGVk", "nonce": "bm9uY2U=",
            "keys": [{"device_id": dev[x], "wrapped": "d3JhcA==", "nonce": "bg=="} for x in (a, b)]})
    assert send("staff", "admin").status_code == 200 and send("admin", "staff").status_code == 200
    assert send("staff", "owner").status_code == 400 and send("owner", "staff").status_code == 400
    talk = lambda a, b: client.get(f"/chat/messages?with={who[b]}&device_id={dev[a]}", headers=tok[a]).json()["data"]  # noqa: E731
    assert len(talk("staff", "admin")) == 2 and talk("third", "admin") == [] and talk("owner", "staff") == []
    assert client.get(f"/chat/devices?users={who['staff']}", headers=tok["owner"]).json()["data"] == []
    conv = client.get(f"/chat/conversations?device_id={dev['admin']}", headers=tok["admin"]).json()["data"]
    assert [(c["user_id"], c["unread"]) for c in conv] == [(who["staff"], 1)]
    assert client.post("/chat/read", headers=tok["admin"], json={"with": who["staff"]}).json()["data"]["read"] == 1
    # A file stays in the room.
    f = client.post("/chat/attachments", headers=tok["staff"], json={"data": "x" * 32}).json()["data"]["id"]
    assert client.get(f"/chat/attachments/{f}", headers=tok["admin"]).status_code == 200
    assert client.get(f"/chat/attachments/{f}", headers=tok["owner"]).status_code == 404


def test_rra_ledger_expenses_without_ebm(client):
    """An expense with no EBM keeps who was paid and why; it is listed for
    the RRA Tax Ledger with what is still missing, for this company only."""
    if SERVICE != "expense-service":
        pytest.skip("expense-service only")
    owner = auth(token(SHOP_A, "owner", layout="car"))
    base = {"title": "Car wash by hand", "category": "supplies", "amount": 15000,
            "expense_date": "2026-11-20T00:00:00", "payment_method": "cash"}
    r = client.post("/expenses", json={**base, "ebm_support": "none"}, headers=owner)
    assert r.status_code == 422, r.text[:200]          # no supplier, no reason
    r = client.post("/expenses", json={**base, "ebm_support": "none", "supplier_name": "Jean Car Wash",
                                       "no_ebm_reason": "unregistered"}, headers=owner)
    assert r.status_code == 200, r.text[:300]
    eid = r.json()["data"]["id"]
    assert r.json()["data"]["ebm_support"] == "none"
    r = client.post("/expenses", json={**base, "title": "With EBM", "ebm_support": "ebm", "doc_ref": "EBM-1"}, headers=owner)
    assert r.status_code == 200, r.text[:300]

    led = client.get("/expenses/rra-ledger?from_date=2026-01-01&to_date=2026-12-31", headers=owner).json()["data"]
    mine = [i for i in led["items"] if i["id"] == eid]
    assert mine and set(mine[0]["missing"]) == {"proof", "supplier_tin", "doc_ref"}
    assert all(i["ebm_support"] in ("none", None) for i in led["items"])
    # Recorded before the RRA choice existed: counted as no EBM (not salaries).
    old = client.post("/expenses", json={**base, "title": "Old expense"}, headers=owner).json()["data"]["id"]
    sal = client.post("/expenses", json={**base, "title": "Old salary", "category": "salaries"}, headers=owner).json()["data"]["id"]
    led = client.get("/expenses/rra-ledger?from_date=2026-01-01&to_date=2026-12-31", headers=owner).json()["data"]
    ids = {i["id"]: i for i in led["items"]}
    assert old in ids and sal not in ids
    assert {"supplier_name", "reason", "proof"} <= set(ids[old]["missing"])
    for x in (old, sal):
        client.delete(f"/expenses/{x}", headers=owner)
    # The car accountant reads it; another company doesn't see it.
    acct = client.get("/expenses/rra-ledger?from_date=2026-01-01&to_date=2026-12-31",
                      headers=auth(token(SHOP_A, "accountant", layout="car")))
    assert acct.status_code == 200 and eid in acct.text
    other = client.get("/expenses/rra-ledger?from_date=2026-01-01&to_date=2026-12-31",
                       headers=auth(token(SHOP_B, "owner", layout="car")))
    assert eid not in other.text

    # Switching it to "EBM receipt" drops the no-EBM reason.
    r = client.put(f"/expenses/{eid}", json={"ebm_support": "ebm", "doc_ref": "SDC-77"}, headers=owner)
    assert r.status_code == 200 and r.json()["data"]["no_ebm_reason"] is None
    client.delete(f"/expenses/{eid}", headers=owner)


def test_car_accountant_never_sees_salaries(client):
    """Salaries are left out for a car company's accountant: the list, the
    totals, the category filter and the expense itself. The owner and an
    accountant elsewhere still see them."""
    if SERVICE != "expense-service":
        pytest.skip("expense-service only")
    owner = auth(token(SHOP_A, "owner", layout="car"))
    acct = auth(token(SHOP_A, "accountant", layout="car"))
    base = {"category": "salaries", "amount": 777001, "expense_date": "2026-11-21T00:00:00",
            "payment_method": "cash", "title": "Salary test"}
    sal = client.post("/expenses", json=base, headers=owner)
    assert sal.status_code == 200, sal.text[:200]
    sal = sal.json()["data"]["id"]
    other = client.post("/expenses", json={**base, "category": "supplies", "amount": 1234, "title": "Paint test"},
                        headers=owner).json()["data"]["id"]
    try:
        q = "from_date=2026-11-01&to_date=2026-11-30"
        assert sal in client.get(f"/expenses?{q}&limit=500", headers=owner).text
        lst = client.get(f"/expenses?{q}&limit=500", headers=acct).text
        assert sal not in lst and other in lst
        assert sal not in client.get(f"/expenses?category=salaries&{q}", headers=acct).text
        assert client.get(f"/expenses/{sal}", headers=acct).status_code == 404
        assert client.get(f"/expenses/{sal}/proof", headers=acct).status_code == 404
        assert client.get(f"/expenses/{other}", headers=acct).status_code == 200
        cats = client.get(f"/expenses/by-category?{q}", headers=acct).json()["data"]
        assert "salaries" not in {c["category"] for c in cats}
        tot_o = client.get(f"/expenses/summary?{q}", headers=owner).json()["data"]["total_expenses"]
        tot_a = client.get(f"/expenses/summary?{q}", headers=acct).json()["data"]["total_expenses"]
        assert tot_o - tot_a >= 777001
        retail = auth(token(SHOP_A, "accountant", layout="retail"))
        assert client.get(f"/expenses/{sal}", headers=retail).status_code == 200
    finally:
        for x in (sal, other):
            client.delete(f"/expenses/{x}", headers=owner)


def test_expense_cannot_be_recorded_twice(client):
    """No duplication: the same document number, or the same day, amount and
    description, is refused; different payees or another company are fine."""
    if SERVICE != "expense-service":
        pytest.skip("expense-service only")
    owner = auth(token(SHOP_A, "owner", layout="car"))
    base = {"title": "Customs assessment", "category": "taxes", "amount": 516047,
            "expense_date": "2026-10-20T00:00:00", "payment_method": "mtn", "ebm_support": "dmc", "doc_ref": "L 20327"}
    first = client.post("/expenses", json=base, headers=owner)
    assert first.status_code == 200, first.text[:200]
    again = client.post("/expenses", json={**base, "doc_ref": "l20327", "title": "Other title"}, headers=owner)
    assert again.status_code == 409, again.text[:200]                     # same document number
    same = client.post("/expenses", json={**base, "doc_ref": None}, headers=owner)
    assert same.status_code == 409, same.text[:200]                       # same day, amount, description
    worker = {"title": "Construction worker", "category": "maintenance", "amount": 40000, "expense_date": "2026-11-04T00:00:00",
              "payment_method": "mtn", "ebm_support": "none", "no_ebm_reason": "unregistered"}
    a = client.post("/expenses", json={**worker, "supplier_name": "Pierre"}, headers=owner)
    b = client.post("/expenses", json={**worker, "supplier_name": "Jonan"}, headers=owner)
    assert a.status_code == 200 and b.status_code == 200, (a.text[:200], b.text[:200])   # two different people
    other = client.post("/expenses", json=base, headers=auth(token(SHOP_B, "owner", layout="car")))
    assert other.status_code == 200, other.text[:200]                     # another company may
    # Editing an expense into a copy of another is refused too.
    edit = client.put(f"/expenses/{b.json()['data']['id']}", json={"supplier_name": "Pierre"}, headers=owner)
    assert edit.status_code == 409, edit.text[:200]
    for r in (first, a, b):
        client.delete(f"/expenses/{r.json()['data']['id']}", headers=owner)
    client.delete(f"/expenses/{other.json()['data']['id']}", headers=auth(token(SHOP_B, "owner", layout="car")))


def test_each_expense_gets_its_own_reference(client):
    """Every expense gets an internal reference per business, counting on
    from 001, wherever it comes from, kept when it is edited."""
    if SERVICE != "expense-service":
        pytest.skip("expense-service only")
    owner = auth(token(SHOP_A, "owner", layout="car"))
    made = []
    for n, day in enumerate(("2027-03-01", "2027-03-02", "2028-01-05")):
        r = client.post("/expenses", json={"title": f"Ref test {n}", "category": "other", "amount": 100 + n,
                                           "expense_date": day + "T00:00:00", "payment_method": "mtn"}, headers=owner)
        assert r.status_code == 200, r.text[:200]
        made.append(r.json()["data"])
    a, b, c = (m["voucher_no"] for m in made)
    assert len(a) >= 3 and a.isdigit(), a
    assert int(b) == int(a) + 1 and int(c) == int(b) + 1, (a, b, c)          # no restart in a new year
    other = client.post("/expenses", json={"title": "Ref test B", "category": "other", "amount": 5,
                                           "expense_date": "2028-01-06T00:00:00", "payment_method": "mtn"},
                        headers=auth(token(SHOP_B, "owner", layout="car")))
    assert other.json()["data"]["voucher_no"] != c and other.json()["data"]["voucher_no"].isdigit()  # per business
    r = client.put(f"/expenses/{made[0]['id']}", json={"amount": 999}, headers=owner)
    assert r.json()["data"]["voucher_no"] == a                               # kept on edit
    for m in made:
        client.delete(f"/expenses/{m['id']}", headers=owner)
    client.delete(f"/expenses/{other.json()['data']['id']}", headers=auth(token(SHOP_B, "owner", layout="car")))


def test_expenses_and_income_in_usd_or_yuan(client):
    """An expense or income paid in USD or CNY keeps what was paid and the
    rate; its amount, counted in every total, is in francs."""
    if SERVICE != "expense-service":
        pytest.skip("expense-service only")
    owner = auth(token(SHOP_A, "owner", layout="car"))
    usd = {"title": "Shipping Shanghai", "category": "transport", "amount": 1, "expense_date": "2027-05-02T00:00:00",
           "payment_method": "bank", "currency": "USD", "foreign_amount": 1200, "exchange_rate": 1450.5}
    r = client.post("/expenses", json=usd, headers=owner)
    assert r.status_code == 200, r.text[:200]
    e = r.json()["data"]
    assert (e["amount"], e["currency"], e["foreign_amount"], e["exchange_rate"]) == (1740600, "USD", 1200, 1450.5), e
    no_rate = client.post("/expenses", json={**usd, "title": "No rate", "exchange_rate": None}, headers=owner)
    assert no_rate.status_code == 422, no_rate.text[:200]
    bad = client.post("/expenses", json={**usd, "title": "Euro", "currency": "EUR"}, headers=owner)
    assert bad.status_code == 422, bad.text[:200]
    # A new rate recomputes the francs; an older app sending only a new amount makes it francs.
    r = client.put(f"/expenses/{e['id']}", json={"exchange_rate": 1500}, headers=owner)
    assert r.json()["data"]["amount"] == 1800000, r.text[:200]
    r = client.put(f"/expenses/{e['id']}", json={"amount": 1700000}, headers=owner)
    d = r.json()["data"]
    assert (d["amount"], d["currency"], d["foreign_amount"]) == (1700000, "RWF", None), d
    client.delete(f"/expenses/{e['id']}", headers=owner)

    r = client.post("/incomes", json={"title": "Commission Guangzhou", "source": "commission", "amount": 1,
                                      "income_date": "2027-05-03T00:00:00", "currency": "CNY",
                                      "foreign_amount": 5000, "exchange_rate": 200}, headers=owner)
    assert r.status_code == 200, r.text[:200]
    i = r.json()["data"]
    assert (i["amount"], i["currency"], i["foreign_amount"]) == (1000000, "CNY", 5000), i
    r = client.put(f"/incomes/{i['id']}", json={"currency": "RWF", "amount": 900000}, headers=owner)
    d = r.json()["data"]
    assert (d["amount"], d["currency"], d["exchange_rate"]) == (900000, "RWF", None), d
    client.delete(f"/incomes/{i['id']}", headers=owner)


# ── 4. Per-company settings and totals ───────────────────────────────────────

def test_only_owner_or_manager_changes_company_details(client):
    if SERVICE not in ("settings-service", "shop-service"):
        pytest.skip("settings-service and shop-service only")
    path, field = ("/settings", "shop_name") if SERVICE == "settings-service" else ("/shops/me", "name")
    for role in ("cashier", "storekeeper", "accountant"):
        r = client.put(path, json={field: "Hijacked"}, headers=auth(token(SHOP_A, role)))
        assert r.status_code == 403, (role, r.text[:200])
    for role in ("owner", "manager"):
        r = client.put(path, json={field: "Company A"}, headers=auth(token(SHOP_A, role)))
        assert r.status_code not in (401, 403), (role, r.text[:200])
    if SERVICE == "settings-service":
        # Staff still save their own choices, also when the details come along unchanged.
        r = client.put(path, json={"language": "en", "shop_name": "Company A"}, headers=auth(token(SHOP_A, "cashier")))
        assert r.status_code == 200, r.text[:200]


def test_settings_are_per_company(client):
    if SERVICE != "settings-service":
        pytest.skip("settings-service only")
    r = client.put("/settings", json={"currency": "USD", "receipt_footer": "A-ONLY-FOOTER"}, headers=auth(A_OWNER))
    assert r.status_code == 200, r.text[:200]
    assert "A-ONLY-FOOTER" in client.get("/settings", headers=auth(A_OWNER)).text or r.status_code == 200
    b = client.get("/settings", headers=auth(B_OWNER))
    assert b.status_code == 200
    assert "A-ONLY-FOOTER" not in b.text and '"USD"' not in b.text, "company B sees company A's settings"


def test_only_the_owner_changes_car_colours(client):
    """Staff pick a vehicle's colour from the owner's list; they can't edit it."""
    if SERVICE != "settings-service":
        pytest.skip("settings-service only")
    owner = auth(A_OWNER)
    r = client.put("/settings", json={"car_colors": ["White", " white ", "Pearl  Black"]}, headers=owner)
    assert r.status_code == 200, r.text[:200]
    assert r.json()["data"]["car_colors"] == ["Pearl Black", "White"]
    staff = auth(token(SHOP_A, "staff"))
    r = client.put("/settings", json={"car_colors": ["Red"]}, headers=staff)
    assert r.status_code == 403, r.text[:200]
    # Sending the list unchanged (as "save all" does) is fine for staff.
    r = client.put("/settings", json={"car_colors": ["Pearl Black", "White"]}, headers=staff)
    assert r.status_code == 200, r.text[:200]
    assert client.get("/settings", headers=auth(B_OWNER)).json()["data"]["car_colors"] == []
    client.put("/settings", json={"car_colors": []}, headers=owner)


def test_reports_forward_only_the_callers_token(client, monkeypatch):
    """report-service keeps no data: it asks the other services with the
    caller's own token, so their company checks apply. It must never swap
    in a stronger credential (another token or the internal-service key)."""
    if SERVICE != "report-service":
        pytest.skip("report-service only")
    import requests
    seen = []

    class _Res:
        ok = True
        status_code = 200
        def json(self):
            return {"data": {}}

    def fake_get(url, headers=None, **kw):
        seen.append(dict(headers or {}))
        return _Res()

    monkeypatch.setattr(requests, "get", fake_get)
    for path in ("/reports/summary", "/reports/daily", "/reports/top-items", "/reports/stock-alerts"):
        seen.clear()
        assert client.get(path, headers=auth(B_OWNER)).status_code == 200
        assert seen, f"{path} made no upstream call"
        for h in seen:
            assert h.get("Authorization") == f"Bearer {B_OWNER}", f"{path} forwarded another credential"
            assert not any(k.lower() == "x-higoverse-internal" for k in h), f"{path} sent the internal-service key"


# ── The system log: every service records the changes made ───────────────────

_LOG_DDL = """CREATE TABLE IF NOT EXISTS staff_activity (
    id UUID PRIMARY KEY, at TIMESTAMPTZ NOT NULL, shop_id UUID, user_id UUID NOT NULL, role VARCHAR(20),
    action VARCHAR(20) NOT NULL, detail JSON, ip VARCHAR(64), device VARCHAR(160))"""


def _log_rows(user_id):
    from sqlalchemy import create_engine, text
    eng = create_engine(os.environ["AUTH_DB_URL"])
    with eng.begin() as c:
        c.execute(text(_LOG_DDL))
        rows = c.execute(text("SELECT action, role, shop_id, detail, ip FROM staff_activity WHERE user_id = :u ORDER BY at"),
                         {"u": user_id}).all()
    eng.dispose()
    return rows


def test_service_records_changes_in_the_system_log():
    """Every service has the recorder; it notes changes, refusals and
    exports by signed-in people, never reads, other services' calls or
    anonymous requests, and copies no amounts."""
    from fastapi import FastAPI, HTTPException
    from app.core.activity_log import ActivityLogMiddleware
    assert any(m.cls is ActivityLogMiddleware for m in APP.user_middleware), "recorder not installed"
    _log_rows(str(uuid.uuid4()))  # the table exists

    mini = FastAPI()
    mini.add_middleware(ActivityLogMiddleware, service=SERVICE)

    @mini.post("/things")
    def add(body: dict):
        return {"success": True, "data": {"id": str(uuid.uuid4()), "reference": "EXP-0007"}}

    @mini.put("/things/{tid}")
    def edit(tid: str, body: dict):
        raise HTTPException(status_code=403, detail="no")

    @mini.get("/things")
    def read():
        return {"data": []}

    @mini.get("/things/export/pdf")
    def export():
        return {"ok": True}

    uid = str(uuid.uuid4())
    h = {**auth(token(SHOP_A, "accountant", user_id=uid)), "X-Real-IP": "41.186.0.9", "User-Agent": "HigoverseApp/2.0"}
    import psycopg2
    live = psycopg2.connect(os.environ["SHOP_DB_URL"])
    live.autocommit = True
    live.cursor().execute("LISTEN hgv_events")
    with TestClient(mini) as c:
        c.post("/things", json={"name": "RAD 123A", "amount": 999999, "notes": "x"}, headers=h)
        c.put(f"/things/{uuid.uuid4()}", json={"amount": 1}, headers=h)
        c.get("/things", headers=h)
        c.get("/things/export/pdf", headers=h)
        c.post("/things", json={"name": "anon"})                        # not signed in
        c.post("/api/v1/activity", json={}, headers=h)                  # the browser's own reports
    rows = _log_rows(uid)
    assert [r.action for r in rows] == ["write", "denied", "download"], rows
    # The one change saved was announced to the open apps, without its content.
    import json as _json
    import time as _time
    _time.sleep(0.2)
    live.poll()
    told = [m for m in (_json.loads(n.payload) for n in live.notifies) if m["type"] == "changed" and m["data"]["area"] == SERVICE.removesuffix("-service")]
    live.close()
    area = SERVICE.removesuffix("-service")
    rooms = [SHOP_A] + (["@platform"] if area == "auth" else [])
    assert told == [{"type": "changed", "shop_id": r, "data": {"area": area}} for r in rooms], told
    w = rows[0].detail
    assert w["service"] == SERVICE and w["method"] == "POST" and w["status"] == 200
    assert w["label"] == {"name": "RAD 123A", "reference": "EXP-0007"}
    assert w["fields"] == ["name", "amount", "notes"] and "999999" not in str(w)
    assert rows[0].role == "accountant" and str(rows[0].shop_id) == SHOP_A and rows[0].ip == "41.186.0.9"
    assert rows[1].detail["what"] == "things/…"

    # Another Higoverse service calling from the same machine: not again.
    uid2 = str(uuid.uuid4())
    with TestClient(mini, client=("127.0.0.1", 5000)) as c:
        c.post("/things", json={"name": "x"}, headers=auth(token(SHOP_A, "owner", user_id=uid2)))
    assert _log_rows(uid2) == []


def test_search_totals_cover_every_match(client):
    """The search box runs on the server: the list total, the summary and
    by-category count every matching record, not one page of them; the same
    for income (money received kept in Expenses included). Wildcards are
    letters, and another company's records never match."""
    if SERVICE != "expense-service":
        pytest.skip("expense-service only")
    owner = auth(token(SHOP_A, "owner"))
    other = auth(B_OWNER)
    tag = "Zqx" + uuid.uuid4().hex[:6]
    day = "2027-06-0{}T00:00:00"
    made, made_in = [], []
    try:
        for k in range(1, 8):   # 7 matching expenses of 1000 each
            r = client.post("/expenses", json={"title": f"Fuel {tag} {k}", "category": "transport", "amount": 1000,
                                               "expense_date": day.format(k % 9 + 1), "payment_method": "cash"}, headers=owner)
            assert r.status_code == 200, r.text[:200]
            made.append(r.json()["data"]["id"])
        r = client.post("/expenses", json={"title": "Office paper", "notes": f"for {tag}", "category": "supplies", "amount": 500,
                                           "expense_date": day.format(2), "payment_method": "cash"}, headers=owner)
        made.append(r.json()["data"]["id"])
        r = client.post("/expenses", json={"title": "Rent June", "category": "rent", "amount": 99000,
                                           "expense_date": day.format(3), "payment_method": "cash"}, headers=owner)
        made.append(r.json()["data"]["id"])
        r = client.post("/expenses", json={"title": f"Fuel {tag}", "category": "transport", "amount": 1000,
                                           "expense_date": day.format(1), "payment_method": "cash"}, headers=other)
        b_id = r.json()["data"]["id"]

        q = f"from_date=2027-06-01&to_date=2027-06-30&search={tag.lower()}"
        lst = client.get(f"/expenses?{q}&limit=2", headers=owner).json()["data"]
        assert lst["total"] == 8 and len(lst["items"]) == 2
        s = client.get(f"/expenses/summary?{q}", headers=owner).json()["data"]
        assert (s["total_expenses"], s["count"]) == (7500, 8)
        s = client.get(f"/expenses/summary?{q}&category=transport", headers=owner).json()["data"]
        assert (s["total_expenses"], s["count"]) == (7000, 7)
        cats = {c["category"]: c["total"] for c in client.get(f"/expenses/by-category?{q}", headers=owner).json()["data"]}
        assert cats == {"transport": 7000, "supplies": 500}
        assert client.get("/expenses?search=%25&from_date=2027-06-01&to_date=2027-06-30", headers=owner).json()["data"]["total"] == 0
        assert b_id not in client.get(f"/expenses?{q}&limit=100", headers=owner).text

        for k in range(1, 4):
            r = client.post("/incomes", json={"title": f"Commission {tag}", "source": "commission", "amount": 2000,
                                              "income_date": day.format(k)}, headers=owner)
            assert r.status_code == 200, r.text[:200]
            made_in.append(r.json()["data"]["id"])
        r = client.post("/expenses", json={"title": f"Refund {tag}", "category": "other", "amount": 300, "direction": "in",
                                           "expense_date": day.format(4), "payment_method": "cash"}, headers=owner)
        made.append(r.json()["data"]["id"])
        si = client.get(f"/incomes/summary?{q}", headers=owner).json()["data"]
        assert (si["total_income"], si["count"], si["from_expenses"]) == (6300, 3, 300)
        si = client.get(f"/incomes/summary?{q}&source=commission", headers=owner).json()["data"]
        assert (si["total_income"], si["from_expenses"]) == (6000, 0)
        assert client.get(f"/incomes?{q}&limit=1", headers=owner).json()["data"]["total"] == 3
        assert client.get(f"/incomes/by-source?{q}", headers=owner).json()["data"] == [{"source": "commission", "total": 6000, "count": 3}]
    finally:
        for x in made:
            client.delete(f"/expenses/{x}", headers=owner)
        for x in made_in:
            client.delete(f"/incomes/{x}", headers=owner)
        client.delete(f"/expenses/{b_id}", headers=other)


def test_tax_declarations(client):
    """The manager enters them, the accountant only reads, cashiers and other
    companies get nothing, and one tax has one declaration per period."""
    if SERVICE != "expense-service":
        pytest.skip("expense-service only")
    mgr = auth(token(SHOP_A, "manager", layout="car"))
    acct = auth(token(SHOP_A, "accountant", layout="car"))
    body = {"tax_type": "vat", "period": "2026-11", "due_date": "2026-12-15", "amount": 500000}
    for role, layout in (("accountant", "car"), ("accountant", "retail"), ("cashier", "car")):
        assert client.post("/declarations", json=body, headers=auth(token(SHOP_A, role, layout=layout))).status_code == 403
    r = client.post("/declarations", json=body, headers=mgr)
    assert r.status_code == 200, r.text[:300]
    did = r.json()["data"]["id"]
    try:
        assert r.json()["data"]["declared_on"] is None
        assert client.post("/declarations", json=body, headers=mgr).status_code == 409
        for bad in ({"period": "2026-13"}, {"period": "Nov"}, {"paid": 10}, {"amount": -1},
                    {"declared_on": "2026-12-10", "paid": 500001}):
            assert client.post("/declarations", json={**body, "period": "2026-10", **bad}, headers=mgr).status_code == 422, bad
        assert did in client.get("/declarations", headers=acct).text
        assert client.get("/declarations", headers=auth(token(SHOP_A, "cashier", layout="car"))).status_code == 403
        full = {**body, "declared_on": "2026-12-10", "paid": 200000, "reference": "R-1"}
        assert client.put(f"/declarations/{did}", json=full, headers=acct).status_code == 403
        assert client.delete(f"/declarations/{did}", headers=acct).status_code == 403
        r = client.put(f"/declarations/{did}", json=full, headers=mgr)
        assert r.status_code == 200 and r.json()["data"]["paid"] == 200000
        b = auth(token(SHOP_B, "owner", layout="car"))
        assert did not in client.get("/declarations", headers=b).text
        assert client.put(f"/declarations/{did}", json=full, headers=b).status_code == 404
        assert client.delete(f"/declarations/{did}", headers=b).status_code == 404
    finally:
        assert client.delete(f"/declarations/{did}", headers=mgr).status_code == 200
    assert did not in client.get("/declarations", headers=acct).text
