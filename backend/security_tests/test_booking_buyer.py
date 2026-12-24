"""A booked car can be given to another customer (POST /proforma/booked-cars/{id}/buyer):
the car and its proforma change together and the deposits stay.

    python security_tests/run.py sale-service
"""
import json
import os
import sys
import uuid

import pytest

sys.path.insert(0, os.path.dirname(__file__))
import harness  # noqa: E402
from harness import auth, token  # noqa: E402

if os.environ.get("HGV_SERVICE", "sale-service") != "sale-service":
    pytest.skip("bookings live in sale-service", allow_module_level=True)

APP = harness.load_service("sale-service")

from fastapi.testclient import TestClient  # noqa: E402

from app.api.routes import proforma  # noqa: E402
from app.core import car_booking, master_data  # noqa: E402
from app.db.database import SessionLocal  # noqa: E402
from app.models.proforma import Proforma  # noqa: E402

CARS: dict[str, dict] = {}
DEPOSITS = [{"amount": 3000, "method": "bank", "date": "2026-12-01", "proforma_deposit_id": "d1"},
            {"amount": 500, "method": "cash", "date": "2026-12-05"}]   # the second from the Vehicles page


def _person(cid, name, id_no="1199"):
    return {"customer": name, "customer_phone": "0788000000", "customer_email": "", "customer_address": "Kigali",
            "customer_id_no": id_no, "customer_tin": "", "customer_company": "", "customer_country": "Rwanda"}


PEOPLE = {"old": _person("old", "Eric"), "new": _person("new", "Aline"), "noid": _person("noid", "Paul", ""),
          "renamed": _person("renamed", "Kivu Ltd")}


def _save(pid, attributes, _t):
    CARS[pid]["attributes"] = attributes
    return True


@pytest.fixture()
def client(monkeypatch):
    CARS.clear()
    get = lambda pid, _t: dict(CARS[pid]) if pid in CARS else None
    monkeypatch.setattr(proforma, "get_product", get)
    monkeypatch.setattr(car_booking, "get_product", get)
    monkeypatch.setattr(car_booking, "update_product_attributes", _save)
    monkeypatch.setattr(master_data, "customer_fields", lambda cid, _t: dict(PEOPLE[cid]))
    with TestClient(APP, raise_server_exceptions=False) as c:
        yield c


def _car(**extra):
    pid = str(uuid.uuid4())
    CARS[pid] = {"id": pid, "name": "TEST car", "quantity": 1, "attributes": json.dumps({
        "plate_no": "RAB 1", "sale_status": "pending", "buyer_customer_id": "old", "buyer_name": "Eric", "buyer_phone": "1",
        "pending_since": "2026-12-01", "agreed_price": "10000", "deposits": json.dumps(DEPOSITS), **extra})}
    return pid


def _proforma(sid, cars):
    with SessionLocal() as db:
        p = Proforma(id=str(uuid.uuid4()), shop_id=sid, invoice_no="PRO-1", date="2026-12-01", valid_until="2026-12-30",
                     customer_id="old", customer="Eric", status="approved", grand_total=10000, subtotal=10000, currency="RWF",
                     deposit_amount=3000, deposits=[{"id": "d1", "amount": 3000, "method": "bank", "date": "2026-12-01"}],
                     lines=[{"product_id": c, "product_name": "TEST car", "qty": 1, "unit_price": 10000} for c in cars])
        db.add(p)
        db.commit()
        return p.id


def _h(sid, layout="car", role="manager"):
    return auth(token(sid, role, layout=layout, name="Ama"))


def _change(c, h, car, to="new", **extra):
    return c.post(f"/proforma/booked-cars/{car}/buyer", headers=h, json={"customer_id": to, **extra})


def test_car_and_proforma_go_to_the_new_buyer(client):
    sid = str(uuid.uuid4())
    car = _car()
    pid = _proforma(sid, [car])
    r = _change(client, _h(sid), car, from_customer_id="old")
    assert r.status_code == 200, r.text
    a = json.loads(CARS[car]["attributes"])
    assert (a["buyer_customer_id"], a["buyer_name"], a["buyer_id_no"]) == ("new", "Aline", "1199")
    assert json.loads(a["deposits"]) == DEPOSITS and a["agreed_price"] == "10000" and a["pending_since"] == "2026-12-01"
    assert "Eric" in a["pending_note"] and a["plate_no"] == "RAB 1"
    p = client.get(f"/proforma/{pid}", headers=_h(sid)).json()["data"]
    assert (p["customer_id"], p["customer"], p["deposit_amount"], p["status"]) == ("new", "Aline", 3000, "approved")


def test_booked_without_a_proforma(client):
    car = _car()
    assert _change(client, _h(str(uuid.uuid4())), car).status_code == 200
    assert json.loads(CARS[car]["attributes"])["buyer_name"] == "Aline"


def test_refused_and_nothing_changes(client):
    sid = str(uuid.uuid4())
    h, car, other = _h(sid), _car(), _car()
    _proforma(sid, [car, other])
    before = CARS[car]["attributes"]
    assert _change(client, h, car).status_code == 409                          # shares its proforma
    assert _change(client, h, car, "noid").status_code == 400                  # no ID number
    assert _change(client, h, car, from_customer_id="x").status_code == 409    # changed meanwhile
    assert _change(client, _h(sid, "retail"), car).status_code == 403
    assert _change(client, _h(sid, role="accountant"), car).status_code == 403
    assert CARS[car]["attributes"] == before
    free = _car(sale_status="")
    assert _change(client, h, free).status_code == 409


def test_same_customer_renamed_since(client):
    """The customer's record was renamed after the booking: the car and its
    proforma (even one with other cars, all theirs) take the new name."""
    sid = str(uuid.uuid4())
    car, other = _car(buyer_customer_id="renamed"), _car(buyer_customer_id="renamed")
    pid = _proforma(sid, [car, other])
    CARS[car]["attributes"] = json.dumps({**json.loads(CARS[car]["attributes"]), "proforma_id": pid})
    r = _change(client, _h(sid), car, "renamed", from_customer_id="renamed")
    assert r.status_code == 200, r.text
    a = json.loads(CARS[car]["attributes"])
    assert a["buyer_name"] == "Kivu Ltd" and json.loads(a["deposits"]) == DEPOSITS
    assert client.get(f"/proforma/{pid}", headers=_h(sid)).json()["data"]["customer"] == "Kivu Ltd"
    assert _change(client, _h(sid), car, "renamed").status_code == 400     # up to date now


def test_another_companys_proforma_is_untouched(client):
    car = _car()
    theirs = str(uuid.uuid4())
    pid = _proforma(theirs, [car])
    assert _change(client, _h(str(uuid.uuid4())), car).status_code == 200
    assert client.get(f"/proforma/{pid}", headers=_h(theirs)).json()["data"]["customer_id"] == "old"


def test_car_is_put_back_when_saving_fails(client, monkeypatch):
    sid = str(uuid.uuid4())
    car = _car()
    _proforma(sid, [car])
    before = CARS[car]["attributes"]
    from sqlalchemy.orm import Session
    def boom(self):
        raise RuntimeError("db down")
    monkeypatch.setattr(Session, "commit", boom)
    assert _change(client, _h(sid), car).status_code == 500
    assert CARS[car]["attributes"] == before


def test_deposit_marked_refundable_on_proforma_and_car(client):
    sid = str(uuid.uuid4())
    car = _car()
    pid = _proforma(sid, [car])
    url = f"/proforma/{pid}/deposits/d1"
    for choice in (False, True):
        r = client.put(url, headers=_h(sid), json={"refundable": choice})
        assert r.status_code == 200 and r.json()["data"]["deposits"][0]["refundable"] is choice
        # Only the proforma's own deposit on the car, nothing else about it.
        assert json.loads(json.loads(CARS[car]["attributes"])["deposits"]) == [{**DEPOSITS[0], "refundable": choice}, DEPOSITS[1]]
    assert client.put(url, headers=_h(sid), json={}).status_code == 422
    assert client.put(f"/proforma/{pid}/deposits/nope", headers=_h(sid), json={"refundable": True}).status_code == 404
    assert client.put(url, headers=_h(str(uuid.uuid4())), json={"refundable": False}).status_code == 404   # another company


def test_new_deposit_keeps_its_choice(client):
    sid = str(uuid.uuid4())
    car = _car()
    pid = _proforma(sid, [car])
    new = {"amount": 100, "method": "cash", "date": "2026-12-02"}
    assert client.post(f"/proforma/{pid}/deposits", headers=_h(sid), json={**new, "refundable": False}).status_code == 200
    r = client.post(f"/proforma/{pid}/deposits", headers=_h(sid), json=new)                       # an older phone app
    assert [d.get("refundable") for d in r.json()["data"]["deposits"]] == [None, False, None]
    assert [d.get("refundable") for d in json.loads(json.loads(CARS[car]["attributes"])["deposits"])] == [None, None, False, None]


def test_sold_proforma_deposit_is_left_alone(client):
    sid = str(uuid.uuid4())
    pid = _proforma(sid, [_car()])
    with SessionLocal() as db:
        db.get(Proforma, pid).status = "sold"
        db.commit()
    assert client.put(f"/proforma/{pid}/deposits/d1", headers=_h(sid), json={"refundable": True}).status_code == 409
