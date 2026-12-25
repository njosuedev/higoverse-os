"""Sales can't be changed or deleted, only refunded (sale-service core/refunds.py).
Synthetic companies on the throwaway local database; products are faked.

    python security_tests/run.py sale-service
"""
import json
import os
import sys
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest

sys.path.insert(0, os.path.dirname(__file__))
import harness  # noqa: E402
from harness import auth, token  # noqa: E402

if os.environ.get("HGV_SERVICE", "sale-service") != "sale-service":
    pytest.skip("refunds live in sale-service", allow_module_level=True)

APP = harness.load_service("sale-service")

from fastapi.testclient import TestClient  # noqa: E402

from app.api.routes import ledger, sales  # noqa: E402
from app.core import refunds  # noqa: E402

PRODUCTS: dict[str, dict] = {}
STOCK_OK = {"ok": True}


def _put(pid, qty, *_):
    PRODUCTS[pid]["quantity"] = qty
    return True


def _restock(pid, qty, attributes, _token):
    if not STOCK_OK["ok"]:
        return False
    PRODUCTS[pid]["quantity"] = qty
    if attributes is not None:
        PRODUCTS[pid]["attributes"] = attributes
    return True


@pytest.fixture()
def client(monkeypatch):
    PRODUCTS.clear()
    STOCK_OK["ok"] = True
    get = lambda pid, _t: dict(PRODUCTS[pid]) if pid in PRODUCTS else None
    monkeypatch.setattr(sales, "get_product", get)
    monkeypatch.setattr(sales, "update_product_stock", _put)
    monkeypatch.setattr(refunds, "get_product", get)
    monkeypatch.setattr(refunds, "restock", _restock)
    monkeypatch.setattr(ledger, "get_car_deposits", lambda _t: [
        {"product_id": p["id"], "name": p["name"], "deposits": json.loads(json.loads(p["attributes"]).get("deposits", "[]"))}
        for p in PRODUCTS.values() if p.get("attributes")])
    with TestClient(APP, raise_server_exceptions=False) as c:
        yield c


def shop(layout="retail"):
    """A new company each time, so totals start at zero."""
    sid = str(uuid.uuid4())
    return lambda role="owner": auth(token(sid, role, layout=layout, name="Ama Owner"))


def product(qty=10, cost=600, attributes=None):
    pid = str(uuid.uuid4())
    PRODUCTS[pid] = {"id": pid, "name": "REF item", "quantity": qty, "cost_price": cost, "attributes": attributes}
    return pid


def sell(c, h, pid, qty=1, price=1000, **extra):
    r = c.post("/sales", headers=h, json={"product_id": pid, "quantity": qty, "unit_price": price, **extra})
    assert r.status_code == 200, r.text
    return r.json()["data"]


def refund(c, h, sid, **body):
    return c.post(f"/sales/{sid}/refund", headers=h, json={"reason": "returned", **body})


def get(c, h, path):
    r = c.get(path, headers=h)
    assert r.status_code == 200, r.text
    return r.json()["data"]


def test_a_sale_is_refunded_not_deleted(client):
    as_ = shop()
    h, pid = as_(), product()
    s = sell(client, h, pid, 3, amount_paid=5000)   # 3,000 paid with a 5,000 note
    assert PRODUCTS[pid]["quantity"] == 7
    r = client.delete(f"/sales/{s['id']}", headers=h)
    assert r.status_code == 409 and "Refund" in r.json()["detail"]
    assert PRODUCTS[pid]["quantity"] == 7

    for role in ("cashier", "storekeeper", "accountant"):
        assert refund(client, as_(role), s["id"]).status_code == 403
        assert client.get(f"/sales/{s['id']}/refund", headers=as_(role)).status_code == 403
    assert refund(client, shop()(), s["id"]).status_code == 404   # another company

    # One of the three comes back.
    assert get(client, h, f"/sales/{s['id']}/refund?quantity=1")["money_back"] == 1000
    d = refund(client, as_("manager"), s["id"], quantity=1, note="Torn bag").json()["data"]
    assert d["money_back"] == 1000 and d["restocked"] and not d["debt_unknown"]
    assert (d["refund"]["quantity"], d["refund"]["total_amount"], d["refund"]["profit"]) == (-1, -1000, -400)
    assert d["refund"]["refunded_by"] == "Ama Owner" and d["sale"]["refunded_quantity"] == 1
    assert PRODUCTS[pid]["quantity"] == 8
    sm = get(client, h, "/sales/summary")
    assert (sm["revenue"], sm["profit"], sm["items_sold"], sm["sales_count"]) == (2000, 800, 2, 1)
    assert (sm["refunded"], sm["refunds_count"]) == (1000, 1)

    # Not more than is left; then the rest; then nothing.
    assert refund(client, h, s["id"], quantity=3).status_code == 400
    assert refund(client, h, s["id"]).json()["data"]["money_back"] == 2000
    assert refund(client, h, s["id"]).status_code == 409
    assert PRODUCTS[pid]["quantity"] == 10
    sm = get(client, h, "/sales/summary")
    assert (sm["revenue"], sm["profit"], sm["items_sold"], sm["sales_count"]) == (0, 0, 0, 1)
    day = get(client, h, "/sales/daily")
    assert len(day) == 1 and day[0]["revenue"] == 0 and day[0]["sales_count"] == 1
    assert get(client, h, "/sales/top-products") == []
    lst = get(client, h, "/sales")
    assert lst["total"] == 3 and lst["refunds"] == 2
    assert get(client, h, f"/sales?product_id={pid}")["items"] == []   # nobody has it now

    # Neither a refunded sale nor a refund can be changed, refunded or deleted.
    ref = d["refund"]["id"]
    assert client.put(f"/sales/{s['id']}", headers=h, json={"quantity": 1}).status_code == 409
    assert client.put(f"/sales/{ref}", headers=h, json={"notes": "x"}).status_code == 409
    assert refund(client, h, ref).status_code == 400
    assert client.delete(f"/sales/{ref}", headers=h).status_code == 409


def test_a_recorded_sale_is_never_changed(client):
    as_ = shop()
    h, pid = as_(), product()
    s = sell(client, h, pid, 3)
    before = get(client, h, f"/sales/{s['id']}")
    for role in ("owner", "admin", "manager", "cashier"):
        for body in ({"quantity": 1}, {"unit_price": 1}, {"notes": "x"}, {"payment_method": "debt"}):
            r = client.put(f"/sales/{s['id']}", headers=as_(role), json=body)
            assert r.status_code == 409 and "Refund" in r.json()["detail"]
    assert get(client, h, f"/sales/{s['id']}") == before
    assert PRODUCTS[pid]["quantity"] == 7
    # Another company doesn't even learn that the sale exists.
    assert client.put(f"/sales/{s['id']}", headers=shop()(), json={"quantity": 1}).status_code == 404


def test_bad_refunds_are_refused(client):
    h, pid = shop()(), product()
    s = sell(client, h, pid)
    assert client.post(f"/sales/{s['id']}/refund", headers=h, json={}).status_code == 422
    assert client.post(f"/sales/{s['id']}/refund", headers=h, json={"reason": "x"}).status_code == 422
    assert refund(client, h, s["id"], quantity=0).status_code == 422
    STOCK_OK["ok"] = False   # stock can't be saved: nothing is refunded
    assert refund(client, h, s["id"]).status_code == 503
    assert get(client, h, f"/sales/{s['id']}")["refunded_quantity"] == 0
    STOCK_OK["ok"] = True
    del PRODUCTS[pid]        # the product is gone: the refund still counts
    d = refund(client, h, s["id"]).json()["data"]
    assert d["restocked"] is False and d["money_back"] == 1000


def test_two_refunds_at_once(client):
    h, pid = shop()(), product()
    s = sell(client, h, pid, 1)
    with ThreadPoolExecutor(4) as ex:
        codes = sorted(r.status_code for r in ex.map(lambda _: refund(client, h, s["id"]), range(4)))
    assert codes == [200, 409, 409, 409]
    assert PRODUCTS[pid]["quantity"] == 10
    assert get(client, h, "/sales/summary")["revenue"] == 0


def test_what_was_owed_comes_off_first(client):
    h, a, b = shop()(), product(), product()
    s1 = sell(client, h, a, 2, 1000, payment_method="debt", amount_paid=0)
    s2 = sell(client, h, b, 1, 3000, payment_method="debt", amount_paid=0)
    debt = client.post("/debts", headers=h, json={"debtor_name": "Eric", "amount_owed": 5000, "amount_paid": 0, "sale_id": s1["id"]}).json()["data"]
    client.put(f"/debts/{debt['id']}", headers=h, json={"amount_paid": 1500})

    # The basket's second sale finds the debt kept on the first.
    p = get(client, h, f"/sales/{s2['id']}/refund")
    assert (p["money_back"], p["off_debt"], p["debt_unknown"]) == (0, 3000, False)
    assert refund(client, h, s2["id"]).json()["data"]["money_back"] == 0
    d = get(client, h, f"/debts/{debt['id']}")
    assert (d["amount_owed"], d["amount_paid"], d["is_paid"]) == (2000, 1500, False)

    # 2,000 left, 1,500 paid: the goods come back, 1,500 is handed over.
    r = refund(client, h, s1["id"], payment_method="mtn").json()["data"]
    assert r["money_back"] == 1500 and r["refund"]["payment_method"] == "mtn"
    d = get(client, h, f"/debts/{debt['id']}")
    assert (d["amount_owed"], d["amount_paid"], d["is_paid"]) == (0, 0, True)

    # On credit without a debt to be found: the app is told.
    s3 = sell(client, h, a, 1, 1000, payment_method="debt", amount_paid=0)
    r = refund(client, h, s3["id"]).json()["data"]
    assert r["debt_unknown"] is True and r["money_back"] == 0


def _balances(c, h):
    lines = get(c, h, "/ledger/lines")["lines"]
    out: dict[str, float] = {}
    for txn in {x["txn"] for x in lines}:
        rows = [x for x in lines if x["txn"] == txn]
        assert round(sum(x["debit"] - x["credit"] for x in rows), 2) == 0, txn
    for x in lines:
        out[x["account"]] = round(out.get(x["account"], 0) + x["debit"] - x["credit"], 2)
    return {k: v for k, v in out.items() if v}, lines


def test_refunded_car_on_credit_in_the_ledger(client):
    h, car = shop("car")(), product(1)
    s = sell(client, h, car, 1, 10_000, customer_id="c1", amount_paid=4000)
    debt = client.post("/debts", headers=h, json={"debtor_name": "Eric", "amount_owed": 10_000, "amount_paid": 4000, "sale_id": s["id"]}).json()["data"]
    client.put(f"/debts/{debt['id']}", headers=h, json={"amount_paid": 5500})
    assert _balances(client, h)[0] == {"1000": 5500, "1100": 4500, "4000": -10_000}
    assert refund(client, h, s["id"]).json()["data"]["money_back"] == 5500
    assert _balances(client, h)[0] == {}   # money back, nothing owed, no sale


def test_refunded_car_with_deposits_is_free_again(client):
    h = shop("car")()
    deposits = [{"amount": 6000, "method": "bank", "date": "2026-11-02"}, {"amount": 4000, "method": "cash", "date": "2026-11-20"}]
    car = product(1, attributes=json.dumps({"plate_no": "RAB 1", "sale_status": "pending", "buyer_customer_id": "c1",
                                            "buyer_name": "Eric", "agreed_price": "10000", "deposits": json.dumps(deposits)}))
    s = sell(client, h, car, 1, 10_000, customer_id="c1", amount_paid=10_000, payment_method="bank")
    before = [x for x in _balances(client, h)[1]]
    assert refund(client, h, s["id"], payment_method="bank").json()["data"]["money_back"] == 10_000
    assert PRODUCTS[car]["quantity"] == 1 and json.loads(PRODUCTS[car]["attributes"]) == {"plate_no": "RAB 1"}
    bal, after = _balances(client, h)
    assert bal == {"1000": 4000, "1010": -4000}   # in by bank and cash, back by bank
    key = lambda x: (x["date"], x["account"], x["debit"], x["credit"])
    assert sorted(map(key, before)) == sorted(key(x) for x in after if x["type"] != "refund")   # past days unchanged

    # The next buyer's deposit and sale are their own.
    PRODUCTS[car]["attributes"] = json.dumps({"sale_status": "pending", "buyer_customer_id": "c2", "buyer_name": "Aline",
                                              "deposits": json.dumps([{"amount": 3000, "method": "cash", "date": "2026-12-19"}])})
    bal, _ = _balances(client, h)
    assert bal == {"1000": 7000, "1010": -4000, "2000": -3000}
    s2 = sell(client, h, car, 1, 9000, customer_id="c2", amount_paid=9000)
    assert get(client, h, f"/sales?product_id={car}&limit=1")["items"][0]["id"] == s2["id"]
    bal, _ = _balances(client, h)
    assert bal == {"1000": 13_000, "1010": -4000, "4000": -9000}

    # Car company staff record sales but don't see the business's money.
    sm = get(client, shop("car")("manager"), "/sales/summary")
    assert sm["revenue"] is None and sm["refunded"] is None


def test_sales_and_booking_fees_received(client):
    """What the Income page of a car company shows: a booking fee and the
    rest of the price are counted once each; only the owner sees them."""
    as_ = shop("car")
    h = as_()
    deposits = [{"amount": 2000, "method": "mtn", "date": "2026-11-02"}]
    car = product(1, attributes=json.dumps({"sale_status": "pending", "buyer_customer_id": "c1", "deposits": json.dumps(deposits)}))
    rows = get(client, h, "/ledger/received")["items"]
    assert [(r["kind"], r["amount"], r["method"], r["date"]) for r in rows] == [("deposit", 2000, "mtn", "2026-11-02")]

    s = sell(client, h, car, 1, 10_000, customer_id="c1", amount_paid=7000, payment_method="bank")
    debt = client.post("/debts", headers=h, json={"debtor_name": "Eric", "amount_owed": 10_000, "amount_paid": 7000, "sale_id": s["id"]}).json()["data"]
    client.put(f"/debts/{debt['id']}", headers=h, json={"amount_paid": 8500})
    rows = {r["kind"]: r for r in get(client, h, "/ledger/received")["items"]}
    assert {k: r["amount"] for k, r in rows.items()} == {"deposit": 2000, "sale": 5000, "payment": 1500}
    assert (rows["sale"]["price"], rows["sale"]["deposits_used"], rows["sale"]["owed"]) == (10_000, 2000, 3000)

    # The period: the booking fee alone, then everything but it.
    old = get(client, h, "/ledger/received?from_date=2026-11-01&to_date=2026-11-30")["items"]
    assert [r["kind"] for r in old] == ["deposit"]
    assert "deposit" not in {r["kind"] for r in get(client, h, "/ledger/received?from_date=2026-11-03")["items"]}

    # Refunded: all the money went back.
    refund(client, h, s["id"])
    assert sum(r["amount"] for r in get(client, h, "/ledger/received")["items"]) == 0

    for role in ("manager", "cashier", "accountant"):
        assert client.get("/ledger/received", headers=as_(role)).status_code == 403
    assert client.get("/ledger/received", headers=shop("retail")()).status_code == 403


def test_growth_chart_gives_the_shape_not_the_amounts(client):
    """Weekly candles of all sales so far, as a share of the highest point.
    A car company's accountant gets them and nothing else about the sales."""
    from datetime import date
    from app.api.routes.sales import growth_candles
    # Seen on a Wednesday: 300 sold long before, 600 last Friday, then 100 refunded on Monday.
    c = growth_candles({date(2026, 3, 4): 300.0, date(2026, 12, 11): 600.0, date(2026, 12, 14): -100.0}, date(2026, 12, 16), 8)
    assert len(c) == 8 and c[0]["open"] == c[0]["close"] == 33.3
    assert c[-2] == {"week": "2026-12-07", "open": 33.3, "close": 100.0, "high": 100.0, "low": 33.3}
    assert c[-1] == {"week": "2026-12-14", "open": 100.0, "close": 88.9, "high": 100.0, "low": 88.9}
    assert all(a["close"] == b["open"] for a, b in zip(c, c[1:]))

    as_ = shop("car")
    h, pid = as_(), product()
    s = sell(client, h, pid, 3, customer_id="c1")
    for role in ("owner", "accountant"):
        r = client.get("/sales/growth", headers=as_(role))
        assert r.status_code == 200 and len(r.json()["data"]) == 26 and "3000" not in r.text
        assert r.json()["data"][-1]["close"] == 100
    for path in ("/sales", "/sales/summary", "/sales/daily", f"/sales/{s['id']}"):
        assert client.get(path, headers=as_("accountant")).status_code == 403
    for role in ("manager", "cashier", "storekeeper"):
        assert client.get("/sales/growth", headers=as_(role)).status_code == 403
    assert get(client, shop("car")("accountant"), "/sales/growth") == []   # another company
