"""auth-service: sign-in, sessions, password reset, team roles and the public
company profile. Synthetic users on the throwaway local database only."""
import os
import sys
import uuid

import pytest

sys.path.insert(0, os.path.dirname(__file__))
import harness  # noqa: E402
from harness import auth  # noqa: E402

assert os.environ["HGV_SERVICE"] == "auth-service"
APP = harness.load_service("auth-service")

from fastapi.testclient import TestClient  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.db.shop_session import ShopSessionLocal  # noqa: E402
from app.models.shop import Shop  # noqa: E402
from app.models.user import User  # noqa: E402

PASSWORD = "Correct-Horse-9"


@pytest.fixture(scope="module")
def client():
    with TestClient(APP, raise_server_exceptions=False) as c:
        yield c


def _company(owner_role="owner"):
    """A new active company with an owner; returns (shop_id, owner_email)."""
    sid = uuid.uuid4()
    tag = sid.hex[:8]
    with ShopSessionLocal() as s:
        s.add(Shop(id=sid, name=f"Sec Co {tag}", email=f"co-{tag}@sectest.example.com", phone="0788000000",
                   tin="123456789", address="Kigali", description='{"_owner": "Private Owner", "_email": "owner@sectest.example.com"}',
                   is_active=True))
        s.commit()
    email = f"owner-{tag}@sectest.example.com"
    with SessionLocal() as s:
        s.add(User(id=uuid.uuid4(), name="Owner", email=email, password_hash=hash_password(PASSWORD),
                   shop_id=sid, role=owner_role, is_active=True))
        s.commit()
    return str(sid), email


def _login(client, email, password=PASSWORD):
    return client.post("/api/v1/auth/login", json={"email": email, "password": password})


def _tokens(client, email):
    r = _login(client, email)
    assert r.status_code == 200, r.text[:200]
    return r.json()["access_token"], r.json()["refresh_token"]


# ── Sign-in ──────────────────────────────────────────────────────────────────

def test_login_does_not_reveal_which_emails_exist(client):
    _, email = _company()
    wrong = _login(client, email, "wrong-password")
    unknown = _login(client, f"nobody-{uuid.uuid4().hex[:6]}@sectest.example.com", "wrong-password")
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


def test_login_brute_force_is_throttled(client):
    _, email = _company()
    codes = [_login(client, email, f"guess-{i}").status_code for i in range(12)]
    assert 429 in codes, f"no throttling after 12 wrong passwords: {codes}"
    # Even the right password waits once the email is locked.
    assert _login(client, email).status_code == 429


def test_forged_client_ip_does_not_reset_the_limit(client):
    """The per-email cap holds whatever address the client claims."""
    _, email = _company()
    codes = [client.post("/api/v1/auth/login", json={"email": email, "password": f"g{i}"},
                         headers={"CF-Connecting-IP": f"10.0.{i}.1"}).status_code for i in range(35)]
    assert 429 in codes, "rotating CF-Connecting-IP avoided every limit"


# ── Sessions ─────────────────────────────────────────────────────────────────

def test_refresh_token_is_single_use_after_logout(client):
    _, email = _company()
    _, refresh = _tokens(client, email)
    assert client.post("/api/v1/auth/logout", json={"refresh_token": refresh}).status_code == 200
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": refresh}).status_code == 401


def test_deactivated_user_cannot_refresh(client):
    _, email = _company()
    _, refresh = _tokens(client, email)
    with SessionLocal() as s:
        s.query(User).filter(User.email == email).update({"is_active": False})
        s.commit()
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": refresh}).status_code == 401


def test_password_change_signs_out_other_devices(client):
    _, email = _company()
    _, stolen = _tokens(client, email)          # another device (or an attacker)
    access, _ = _tokens(client, email)          # this device
    r = client.put("/api/v1/auth/change-password", headers=auth(access),
                   json={"current_password": PASSWORD, "new_password": "New-Password-123"})
    assert r.status_code == 200, r.text[:200]
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": stolen}).status_code == 401, \
        "a session from before the password change still works"


def test_password_reset_signs_out_every_device(client, monkeypatch):
    _, email = _company()
    _, stolen = _tokens(client, email)
    sent = {}
    import app.api.v1.auth as auth_routes
    monkeypatch.setattr(auth_routes, "send_otp_email", lambda to, otp: sent.update(otp=otp))
    assert client.post("/api/v1/auth/forgot-password", json={"email": email}).status_code == 200
    r = client.post("/api/v1/auth/reset-password", json={"email": email, "otp": sent["otp"], "new_password": "Reset-Password-123"})
    assert r.status_code == 200, r.text[:200]
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": stolen}).status_code == 401, \
        "a session from before the password reset still works"


def test_reset_code_guessing_is_limited(client, monkeypatch):
    _, email = _company()
    sent = {}
    import app.api.v1.auth as auth_routes
    monkeypatch.setattr(auth_routes, "send_otp_email", lambda to, otp: sent.update(otp=otp))
    client.post("/api/v1/auth/forgot-password", json={"email": email})
    wrong = f"{(int(sent['otp']) + 1) % 10**6:06d}"
    codes = [client.post("/api/v1/auth/reset-password", json={"email": email, "otp": wrong, "new_password": "x" * 10}).status_code
             for _ in range(6)]
    assert 429 in codes
    # The real code no longer works either.
    r = client.post("/api/v1/auth/reset-password", json={"email": email, "otp": sent["otp"], "new_password": "x" * 10})
    assert r.status_code in (400, 429)


def test_forgot_password_does_not_reveal_which_emails_exist(client, monkeypatch):
    _, email = _company()
    import app.api.v1.auth as auth_routes
    monkeypatch.setattr(auth_routes, "send_otp_email", lambda to, otp: None)
    known = client.post("/api/v1/auth/forgot-password", json={"email": email})
    unknown = client.post("/api/v1/auth/forgot-password", json={"email": f"nobody-{uuid.uuid4().hex[:6]}@sectest.example.com"})
    assert known.status_code == unknown.status_code == 200 and known.json() == unknown.json()


# ── Team roles ───────────────────────────────────────────────────────────────

def _employee(client, access, role="cashier"):
    r = client.post("/api/v1/team", headers=auth(access), json={
        "name": "Staff", "email": f"staff-{uuid.uuid4().hex[:8]}@sectest.example.com", "password": "Staff-Pass-123", "role": role})
    return r


@pytest.mark.parametrize("role", ["admin", "owner", "superuser"])
def test_owner_cannot_create_privileged_roles(client, role):
    _, email = _company()
    access, _ = _tokens(client, email)
    assert _employee(client, access, role).status_code == 422


def test_owner_cannot_promote_staff_to_admin(client):
    _, email = _company()
    access, _ = _tokens(client, email)
    emp = _employee(client, access).json()["data"]["id"]
    r = client.patch(f"/api/v1/team/{emp}", headers=auth(access), json={"role": "admin"})
    assert r.status_code == 422


def test_other_company_cannot_touch_my_staff(client):
    _, a_email = _company()
    _, b_email = _company()
    a_access, _ = _tokens(client, a_email)
    b_access, _ = _tokens(client, b_email)
    emp = _employee(client, a_access).json()["data"]["id"]
    assert client.patch(f"/api/v1/team/{emp}", headers=auth(b_access), json={"is_active": False}).status_code == 404
    assert client.delete(f"/api/v1/team/{emp}", headers=auth(b_access)).status_code == 404
    team_b = client.get("/api/v1/team", headers=auth(b_access)).text
    assert emp not in team_b


def test_cashier_cannot_manage_team(client):
    _, email = _company()
    access, _ = _tokens(client, email)
    staff_email = f"cashier-{uuid.uuid4().hex[:8]}@sectest.example.com"
    client.post("/api/v1/team", headers=auth(access), json={"name": "C", "email": staff_email, "password": "Staff-Pass-123", "role": "cashier"})
    c_access = _login(client, staff_email, "Staff-Pass-123").json()["access_token"]
    assert _employee(client, c_access).status_code == 403


def test_profile_update_cannot_change_role_or_company(client):
    sid, email = _company()
    access, _ = _tokens(client, email)
    other = str(uuid.uuid4())
    client.put("/api/v1/auth/profile", headers=auth(access), json={"name": "Renamed", "role": "admin", "shop_id": other})
    with SessionLocal() as s:
        u = s.query(User).filter(User.email == email).first()
        assert u.role == "owner" and str(u.shop_id) == sid


# ── Public company profile ───────────────────────────────────────────────────

PRIVATE_FIELDS = ("email", "tin", "description")


def test_public_profile_hides_private_details(client):
    sid, _ = _company()
    r = client.get(f"/api/v1/shops/{sid}")
    assert r.status_code == 200
    data = r.json()["data"]
    assert data["name"]
    leaked = [k for k in PRIVATE_FIELDS if data.get(k)]
    assert not leaked, f"anyone can read {leaked} of any company"


def test_other_company_sees_only_public_profile(client):
    sid, _ = _company()
    _, b_email = _company()
    b_access, _ = _tokens(client, b_email)
    data = client.get(f"/api/v1/shops/{sid}", headers=auth(b_access)).json()["data"]
    assert not [k for k in PRIVATE_FIELDS if data.get(k)]


def test_own_company_sees_full_profile(client):
    sid, email = _company()
    access, _ = _tokens(client, email)
    data = client.get(f"/api/v1/shops/{sid}", headers=auth(access)).json()["data"]
    assert data.get("email") and data.get("tin")


@pytest.mark.parametrize("role,allowed", [("owner", True), ("admin", True), ("manager", True),
                                          ("cashier", False), ("storekeeper", False), ("accountant", False)])
def test_only_owner_or_manager_changes_company_details(client, role, allowed):
    sid, email = _company(owner_role="cashier")
    access, _ = _tokens(client, email)
    with SessionLocal() as s:
        s.query(User).filter(User.email == email).update({"role": role})
        s.commit()
    r = client.put("/api/v1/shop", headers=auth(access), json={"name": "Renamed Co"})
    assert r.status_code == (200 if allowed else 403), r.text[:200]
    data = client.get("/api/v1/shop", headers=auth(access)).json()["data"]
    assert (data["name"] == "Renamed Co") is allowed
    # Being online still counts for everyone.
    assert client.patch("/api/v1/shop/heartbeat", headers=auth(access)).status_code == 200


def test_company_directory_needs_login(client):
    assert client.get("/api/v1/shops").status_code in (401, 403)


def test_reset_requests_capped_per_day(client, monkeypatch):
    _, email = _company()
    import app.api.v1.auth as auth_routes
    import app.core.throttle as th
    monkeypatch.setattr(auth_routes, "send_otp_email", lambda to, otp: None)
    codes = []
    for _ in range(11):
        th.reset_requests.clear(email)  # step past the 15-minute limit
        codes.append(client.post("/api/v1/auth/forgot-password", json={"email": email}).status_code)
    assert codes[:10] == [200] * 10 and codes[10] == 429, codes


def test_full_profile_is_never_publicly_cached(client):
    sid, email = _company()
    access, _ = _tokens(client, email)
    own = client.get(f"/api/v1/shops/{sid}", headers=auth(access))
    assert "no-store" in own.headers.get("cache-control", "") and "private" in own.headers.get("cache-control", "")
    anon = client.get(f"/api/v1/shops/{sid}")
    assert "Authorization" in anon.headers.get("vary", "")


# ── Platform admin two-step sign-in ──────────────────────────────────────────

def _admin():
    email = f"admin-{uuid.uuid4().hex[:8]}@sectest.example.com"
    with SessionLocal() as s:
        s.add(User(id=uuid.uuid4(), name="Admin", email=email, password_hash=hash_password(PASSWORD),
                   shop_id=None, role="admin", is_active=True))
        s.commit()
    return email


def _now_code(secret, step=0):
    import time
    from app.core import mfa
    return mfa._code(secret, int(time.time()) // mfa.STEP + step)


def _enable(client, email):
    access, refresh = _tokens(client, email)
    secret = client.post("/api/v1/auth/mfa/setup", headers=auth(access)).json()["data"]["secret"]
    r = client.post("/api/v1/auth/mfa/enable", headers=auth(access), json={"code": _now_code(secret)})
    assert r.status_code == 200, r.text[:200]
    return secret, r.json(), refresh


def test_admin_without_two_step_signs_in_as_before(client):
    email = _admin()
    r = _login(client, email)
    assert r.status_code == 200 and r.json().get("access_token")


def test_two_step_is_admin_only(client):
    _, email = _company()
    access, _ = _tokens(client, email)
    assert client.post("/api/v1/auth/mfa/setup", headers=auth(access)).status_code == 403


def test_setup_alone_does_not_change_sign_in(client):
    email = _admin()
    access, _ = _tokens(client, email)
    client.post("/api/v1/auth/mfa/setup", headers=auth(access))
    assert _login(client, email).json().get("access_token"), "a half-finished setup must never lock the admin out"


def test_enable_needs_a_working_code(client):
    email = _admin()
    access, _ = _tokens(client, email)
    client.post("/api/v1/auth/mfa/setup", headers=auth(access))
    assert client.post("/api/v1/auth/mfa/enable", headers=auth(access), json={"code": "000000"}).status_code in (400, 429)
    assert _login(client, email).json().get("access_token")


def test_after_enabling_password_alone_gives_no_session(client):
    email = _admin()
    secret, enabled, old_refresh = _enable(client, email)
    assert len(enabled["data"]["recovery_codes"]) == 10 and enabled.get("access_token")
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh}).status_code == 401, \
        "sessions from before two-step was turned on must end"
    r = _login(client, email)
    assert r.status_code == 200
    body = r.json()
    assert body.get("mfa_required") and body.get("mfa_ticket") and not body.get("access_token") and not body.get("refresh_token")


def test_ticket_is_not_an_access_token(client):
    email = _admin()
    _enable(client, email)
    ticket = _login(client, email).json()["mfa_ticket"]
    assert client.get("/api/v1/me", headers=auth(ticket)).status_code == 401
    assert client.get("/api/v1/admin/stats", headers=auth(ticket)).status_code in (401, 403)


def test_code_completes_sign_in_once(client):
    email = _admin()
    secret, _, _ = _enable(client, email)
    import time
    from app.core import mfa
    time.sleep(max(0, mfa.STEP - time.time() % mfa.STEP) + 0.5)   # a fresh time step
    code = _now_code(secret)
    ticket = _login(client, email).json()["mfa_ticket"]
    r = client.post("/api/v1/auth/mfa/verify", json={"mfa_ticket": ticket, "code": code})
    assert r.status_code == 200 and r.json().get("access_token") and r.json().get("refresh_token")
    ticket = _login(client, email).json()["mfa_ticket"]
    again = client.post("/api/v1/auth/mfa/verify", json={"mfa_ticket": ticket, "code": code})
    assert again.status_code == 400, "the same code worked twice"


def test_code_guessing_is_limited(client):
    email = _admin()
    secret, _, _ = _enable(client, email)
    ticket = _login(client, email).json()["mfa_ticket"]
    wrong = f"{(int(_now_code(secret)) + 500000) % 10**6:06d}"
    codes = [client.post("/api/v1/auth/mfa/verify", json={"mfa_ticket": ticket, "code": wrong}).status_code for _ in range(6)]
    assert codes[:5] == [400] * 5 and codes[5] == 429, codes


def test_recovery_code_works_once(client):
    email = _admin()
    _, enabled, _ = _enable(client, email)
    rc = enabled["data"]["recovery_codes"][0]
    ticket = _login(client, email).json()["mfa_ticket"]
    assert client.post("/api/v1/auth/mfa/verify", json={"mfa_ticket": ticket, "code": rc}).status_code == 200
    ticket = _login(client, email).json()["mfa_ticket"]
    assert client.post("/api/v1/auth/mfa/verify", json={"mfa_ticket": ticket, "code": rc}).status_code == 400


def test_forged_or_expired_ticket_refused(client):
    email = _admin()
    secret, _, _ = _enable(client, email)
    from jose import jwt
    from datetime import datetime, timedelta, timezone
    with SessionLocal() as s:
        uid = str(s.query(User).filter(User.email == email).first().id)
    forged = jwt.encode({"sub": uid, "typ": "mfa", "exp": datetime.now(timezone.utc) + timedelta(minutes=5)},
                        harness.TEST_SECRET, algorithm="HS256")   # signed with the plain key: not a ticket
    assert client.post("/api/v1/auth/mfa/verify", json={"mfa_ticket": forged, "code": _now_code(secret)}).status_code == 401


def test_disable_needs_password_and_code(client):
    email = _admin()
    secret, enabled, _ = _enable(client, email)
    access = enabled["access_token"]
    rc = enabled["data"]["recovery_codes"]
    assert client.post("/api/v1/auth/mfa/disable", headers=auth(access), json={"password": "wrong", "code": rc[0]}).status_code == 400
    assert client.post("/api/v1/auth/mfa/disable", headers=auth(access), json={"password": PASSWORD, "code": rc[1]}).status_code == 200
    assert _login(client, email).json().get("access_token")


# ── Setting a password for someone (no email needed) ─────────────────────────

def _staff(client, owner_access, role="cashier"):
    email = f"staff-{uuid.uuid4().hex[:8]}@sectest.example.com"
    r = client.post("/api/v1/team", headers=auth(owner_access),
                    json={"name": "Staff", "email": email, "password": "Staff-Pass-123", "role": role})
    assert r.status_code in (200, 201), r.text[:200]
    return r.json()["data"]["id"], email


def test_owner_sets_staff_password_and_signs_them_out(client):
    _, owner = _company()
    access, _ = _tokens(client, owner)
    sid, email = _staff(client, access)
    old_refresh = _login(client, email, "Staff-Pass-123").json()["refresh_token"]
    r = client.patch(f"/api/v1/team/{sid}/password", headers=auth(access), json={"new_password": "Brand-New-456"})
    assert r.status_code == 200, r.text[:200]
    assert _login(client, email, "Staff-Pass-123").status_code == 401
    assert _login(client, email, "Brand-New-456").status_code == 200
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh}).status_code == 401


def test_set_password_needs_8_characters(client):
    _, owner = _company()
    access, _ = _tokens(client, owner)
    sid, _ = _staff(client, access)
    assert client.patch(f"/api/v1/team/{sid}/password", headers=auth(access), json={"new_password": "short"}).status_code == 422


def test_other_company_cannot_set_my_staff_password(client):
    _, a = _company()
    _, b = _company()
    a_access, _ = _tokens(client, a)
    b_access, _ = _tokens(client, b)
    sid, email = _staff(client, a_access)
    assert client.patch(f"/api/v1/team/{sid}/password", headers=auth(b_access), json={"new_password": "Hijacked-789"}).status_code == 404
    assert _login(client, email, "Hijacked-789").status_code == 401


@pytest.mark.parametrize("role", ["manager", "cashier", "accountant", "storekeeper"])
def test_staff_cannot_set_passwords(client, role):
    _, owner = _company()
    access, _ = _tokens(client, owner)
    target, _ = _staff(client, access)
    _, actor_email = _staff(client, access, role)
    actor = _login(client, actor_email, "Staff-Pass-123").json()["access_token"]
    assert client.patch(f"/api/v1/team/{target}/password", headers=auth(actor), json={"new_password": "Takeover-123"}).status_code == 403


def test_owner_cannot_set_owner_or_admin_password(client):
    _, a = _company()
    _, other_owner = _company()
    a_access, _ = _tokens(client, a)
    admin_email = _admin()
    with SessionLocal() as s:
        ids = [str(s.query(User).filter(User.email == e).first().id) for e in (a, other_owner, admin_email)]
    for uid in ids:
        assert client.patch(f"/api/v1/team/{uid}/password", headers=auth(a_access), json={"new_password": "Takeover-123"}).status_code == 404


def test_admin_sets_any_users_password(client):
    _, owner = _company()
    old_refresh = _tokens(client, owner)[1]
    admin_access, _ = _tokens(client, _admin())
    with SessionLocal() as s:
        uid = str(s.query(User).filter(User.email == owner).first().id)
    r = client.patch(f"/api/v1/admin/users/{uid}/password", headers=auth(admin_access), json={"new_password": "Admin-Set-123"})
    assert r.status_code == 200, r.text[:200]
    assert _login(client, owner, "Admin-Set-123").status_code == 200
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh}).status_code == 401


def test_only_admin_uses_admin_set_password(client):
    _, owner = _company()
    _, victim = _company()
    access, _ = _tokens(client, owner)
    with SessionLocal() as s:
        uid = str(s.query(User).filter(User.email == victim).first().id)
    assert client.patch(f"/api/v1/admin/users/{uid}/password", headers=auth(access), json={"new_password": "Takeover-123"}).status_code == 403


# ── Platform admin: companies and their people ───────────────────────────────

def _admin_h(client):
    return auth(_tokens(client, _admin())[0])


def _uid(email):
    with SessionLocal() as s:
        return str(s.query(User).filter(User.email == email).first().id)


def _admin_company(client, h):
    email = f"own-{uuid.uuid4().hex[:8]}@sectest.example.com"
    r = client.post("/api/v1/admin/shops", headers=h, json={
        "shop_name": "Admin Co", "phone": "0788123456", "tin": "123456789",
        "owner_email": email, "owner_password": PASSWORD, "owner_name": "Owner"})
    assert r.status_code == 200, r.text[:200]
    return r.json()["data"]["shop_id"], email


def _admin_staff(client, h, sid, role="cashier"):
    r = client.post("/api/v1/admin/users", headers=h, json={
        "shop_id": sid, "email": f"st-{uuid.uuid4().hex[:8]}@sectest.example.com", "password": PASSWORD, "role": role})
    assert r.status_code == 200, r.text[:200]
    return r.json()["data"]


def _insert(engine, table, sid):
    from sqlalchemy import text
    with engine.begin() as c:
        c.execute(text(f"INSERT INTO {table} (id, shop_id, created_at) VALUES (:i, :s, now())"),
                  {"i": str(uuid.uuid4()), "s": sid})


@pytest.fixture
def business_tables():
    """Minimal business tables on the throwaway database, dropped afterwards
    when this test made them (the real services create the full ones)."""
    from sqlalchemy import text
    from app.db.shop_session import shop_engine
    made = []
    with shop_engine.begin() as c:
        for t in ("sales", "products"):
            if c.execute(text(f"SELECT to_regclass('public.{t}')")).scalar() is None:
                c.execute(text(f"CREATE TABLE {t} (id varchar PRIMARY KEY, shop_id varchar NOT NULL, "
                               f"created_at timestamptz NOT NULL DEFAULT now())"))
                made.append(t)
    yield lambda t, sid: _insert(shop_engine, t, sid)
    with shop_engine.begin() as c:
        for t in made:
            c.execute(text(f"DROP TABLE {t}"))


def test_admin_crud_round_trip(client):
    h = _admin_h(client)
    sid, owner = _admin_company(client, h)
    r = client.patch(f"/api/v1/admin/shops/{sid}", headers=h, json={"name": "Renamed Co"})
    assert r.json()["data"]["name"] == "Renamed Co"
    staff = _admin_staff(client, h, sid)
    assert staff["shop_name"] == "Renamed Co"
    # Every reply keeps the person's company (the list used to lose it).
    for r in (client.patch(f"/api/v1/admin/users/{staff['id']}/role", headers=h, json={"role": "manager"}),
              client.patch(f"/api/v1/admin/users/{staff['id']}/toggle", headers=h),
              client.patch(f"/api/v1/admin/users/{staff['id']}", headers=h, json={"name": "New Name"})):
        assert r.status_code == 200, r.text[:200]
        assert r.json()["data"]["shop_name"] == "Renamed Co"
    listed = {u["id"]: u for u in client.get("/api/v1/admin/users", headers=h).json()["data"]}
    assert listed[staff["id"]]["role"] == "manager" and listed[staff["id"]]["name"] == "New Name"
    assert listed[_uid(owner)]["shop_id"] == sid


@pytest.mark.parametrize("how", ["create", "promote"])
def test_company_people_never_become_platform_admin(client, how):
    h = _admin_h(client)
    sid, _ = _admin_company(client, h)
    if how == "create":
        r = client.post("/api/v1/admin/users", headers=h, json={
            "shop_id": sid, "email": f"x-{uuid.uuid4().hex[:8]}@sectest.example.com",
            "password": PASSWORD, "role": "admin"})
    else:
        staff = _admin_staff(client, h, sid)
        r = client.patch(f"/api/v1/admin/users/{staff['id']}/role", headers=h, json={"role": "admin"})
    assert r.status_code == 422
    with SessionLocal() as s:
        assert s.query(User).filter(User.shop_id == sid, User.role == "admin").count() == 0


def test_platform_admin_gets_no_company_role(client):
    h = _admin_h(client)
    other = _uid(_admin())
    assert client.patch(f"/api/v1/admin/users/{other}/role", headers=h, json={"role": "owner"}).status_code == 400


def test_deleting_a_signed_in_user_works(client):
    h = _admin_h(client)
    sid, owner = _admin_company(client, h)
    staff = _admin_staff(client, h, sid)
    _tokens(client, staff["email"])  # has a session now
    r = client.delete(f"/api/v1/admin/users/{staff['id']}", headers=h)
    assert r.status_code == 200, r.text[:200]
    # Only that person goes: the company and its owner stay.
    with ShopSessionLocal() as s:
        assert s.query(Shop).filter(Shop.id == sid).count() == 1
    assert _login(client, owner).status_code == 200


def test_company_must_be_off_and_empty_to_delete(client, business_tables):
    h = _admin_h(client)
    sid, owner = _admin_company(client, h)
    _tokens(client, owner)
    assert client.delete(f"/api/v1/admin/shops/{sid}", headers=h).status_code == 409  # still on
    assert client.patch(f"/api/v1/admin/shops/{sid}/toggle", headers=h).json()["data"]["is_active"] is False
    business_tables("sales", sid)
    r = client.delete(f"/api/v1/admin/shops/{sid}", headers=h)
    assert r.status_code == 409 and r.json()["detail"]["records"] == {"sales": 1}
    with ShopSessionLocal() as s:
        assert s.query(Shop).filter(Shop.id == sid).count() == 1  # nothing deleted


def test_empty_company_with_signed_in_people_deletes(client):
    h = _admin_h(client)
    sid, owner = _admin_company(client, h)
    _tokens(client, owner)
    client.patch(f"/api/v1/admin/shops/{sid}/toggle", headers=h)
    r = client.delete(f"/api/v1/admin/shops/{sid}", headers=h)
    assert r.status_code == 200, r.text[:200]
    assert _login(client, owner).status_code == 401


def test_turning_off_signs_people_out(client):
    h = _admin_h(client)
    sid, owner = _admin_company(client, h)
    staff = _admin_staff(client, h, sid)
    _, owner_refresh = _tokens(client, owner)
    _, staff_refresh = _tokens(client, staff["email"])
    client.patch(f"/api/v1/admin/users/{staff['id']}/toggle", headers=h)
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": staff_refresh}).status_code == 401
    client.patch(f"/api/v1/admin/shops/{sid}/toggle", headers=h)
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": owner_refresh}).status_code in (401, 403)
    assert _login(client, owner).status_code == 403


def test_user_edit_checks_email(client):
    h = _admin_h(client)
    sid, owner = _admin_company(client, h)
    staff = _admin_staff(client, h, sid)
    assert client.patch(f"/api/v1/admin/users/{staff['id']}", headers=h, json={"email": "not-an-email"}).status_code == 422
    assert client.patch(f"/api/v1/admin/users/{staff['id']}", headers=h, json={"email": owner.upper()}).status_code == 400
    # Only name and email: not the role, the company or the active flag.
    client.patch(f"/api/v1/admin/users/{staff['id']}", headers=h, json={"role": "owner", "shop_id": None, "is_active": False})
    with SessionLocal() as s:
        u = s.query(User).filter(User.id == staff["id"]).first()
        assert (u.role, str(u.shop_id), u.is_active) == ("cashier", sid, True)


def test_admin_actions_are_logged(client):
    h = _admin_h(client)
    sid, _ = _admin_company(client, h)
    staff = _admin_staff(client, h, sid)
    client.patch(f"/api/v1/admin/users/{staff['id']}/role", headers=h, json={"role": "manager"})
    client.patch(f"/api/v1/admin/shops/{sid}/toggle", headers=h)
    log = client.get("/api/v1/admin/audit", headers=h).json()["data"]
    mine = [(e["action"], e["target_id"]) for e in log]
    assert ("shop.create", sid) in mine and ("shop.disable", sid) in mine
    assert ("user.create", staff["id"]) in mine
    role = next(e for e in log if e["action"] == "user.role" and e["target_id"] == staff["id"])
    assert role["detail"] == {"from": "cashier", "to": "manager"}


def test_insights_track_each_company(client, business_tables):
    h = _admin_h(client)
    busy, _ = _admin_company(client, h)
    quiet, _ = _admin_company(client, h)
    for _ in range(3):
        business_tables("sales", busy)
    business_tables("products", busy)
    business_tables("products", quiet)  # setting up: products, no sale yet
    r = client.get("/api/v1/admin/insights", headers=h)
    assert r.status_code == 200, r.text[:200]
    d = r.json()["data"]
    by = {c["shop_id"]: c for c in d["companies"]}
    assert by[busy]["sales_30d"] == 3 and by[busy]["products"] == 1 and by[busy]["health"] == "active"
    assert by[busy]["monthly_sales"][-1] == 3 and by[busy]["setup"]["first_sale"] is True
    assert by[quiet]["sales_total"] == 0 and by[quiet]["health"] == "new"
    assert len(d["timeline"]) == 12 and d["timeline"][-1]["sales"] >= 3
    # Activity only: no money figures for any company.
    assert not any(k in by[busy] for k in ("revenue", "profit", "total_amount"))


@pytest.mark.parametrize("path", ["/api/v1/admin/insights", "/api/v1/admin/audit"])
def test_insights_and_log_are_admin_only(client, path):
    _, owner = _company()
    access, _ = _tokens(client, owner)
    assert client.get(path, headers=auth(access)).status_code == 403


# ── Platform admin: Higoverse's own tax clients ──────────────────────────────

def test_tax_clients_admin_crud(client):
    h = _admin_h(client)
    tin = str(uuid.uuid4().int)[:9]
    r = client.post("/api/v1/admin/tax-clients", headers=h,
                    json={"name": "  Example  Trading Ltd ", "delegate": "Jane", "phone": "788000001", "tin": tin})
    assert r.status_code == 201, r.text[:200]
    c = r.json()["data"]
    assert c["name"] == "Example Trading Ltd" and c["phone"] == "+250788000001" and c["tin"] == tin
    # One client per TIN.
    assert client.post("/api/v1/admin/tax-clients", headers=h, json={"name": "Copy", "tin": tin}).status_code == 409
    # Checked like a company's TIN and phone.
    assert client.post("/api/v1/admin/tax-clients", headers=h, json={"name": "X", "tin": "123"}).status_code == 422
    assert client.post("/api/v1/admin/tax-clients", headers=h, json={"name": "X", "phone": "12"}).status_code == 422
    r = client.patch(f"/api/v1/admin/tax-clients/{c['id']}", headers=h, json={"delegate": "Doe", "phone": ""})
    assert r.status_code == 200 and r.json()["data"]["delegate"] == "Doe" and r.json()["data"]["phone"] is None
    ids = [x["id"] for x in client.get("/api/v1/admin/tax-clients", headers=h).json()["data"]]
    assert c["id"] in ids
    assert client.delete(f"/api/v1/admin/tax-clients/{c['id']}", headers=h).status_code == 200
    assert client.get("/api/v1/admin/tax-clients", headers=h).json()["data"] == [] or \
        c["id"] not in [x["id"] for x in client.get("/api/v1/admin/tax-clients", headers=h).json()["data"]]
    actions = [e["action"] for e in client.get("/api/v1/admin/audit", headers=h).json()["data"] if e["target_id"] == c["id"]]
    assert {"client.create", "client.edit", "client.delete"} <= set(actions)


def test_tax_client_import_skips_known_tins(client):
    h = _admin_h(client)
    t1, t2 = str(uuid.uuid4().int)[:9], str(uuid.uuid4().int)[-9:]
    client.post("/api/v1/admin/tax-clients", headers=h, json={"name": "Already here", "tin": t1})
    r = client.post("/api/v1/admin/tax-clients/import", headers=h, json={"rows": [
        {"name": "Again", "tin": t1}, {"name": "New one", "tin": t2, "phone": "0788000002"},
        {"name": "Twice", "tin": t2}, {"name": "No TIN"},
    ]})
    assert r.status_code == 200, r.text[:200]
    assert r.json()["data"] == {"added": 2, "skipped": ["Again", "Twice"]}
    names = {x["name"] for x in client.get("/api/v1/admin/tax-clients", headers=h).json()["data"]}
    assert {"Already here", "New one", "No TIN"} <= names and "Again" not in names


def test_tax_clients_are_admin_only(client):
    _, owner = _company()
    access, _ = _tokens(client, owner)
    assert client.get("/api/v1/admin/tax-clients", headers=auth(access)).status_code == 403
    assert client.post("/api/v1/admin/tax-clients", headers=auth(access), json={"name": "X"}).status_code == 403
    assert client.post("/api/v1/admin/tax-clients/import", headers=auth(access), json={"rows": [{"name": "X"}]}).status_code == 403


# ── Higoverse's own expenses: salaries and other costs ───────────────────────

def test_hv_expenses_salaries_and_month_summary(client):
    h = _admin_h(client)
    per = "2031-03"   # a month no other test uses
    r = client.post("/api/v1/admin/hv-employees", headers=h, json={
        "name": " Test  Employee ", "position": "Developer", "monthly_salary": "300,000", "start_date": "2031-02-10"})
    assert r.status_code == 201, r.text[:200]
    e = r.json()["data"]
    assert e["name"] == "Test Employee" and e["monthly_salary"] == 300000
    # A salary needs its employee; another cost needs to say what it was.
    assert client.post("/api/v1/admin/hv-expenses", headers=h, json={
        "period": per, "category": "salary", "amount": 1, "spent_on": "2031-03-30"}).status_code == 422
    assert client.post("/api/v1/admin/hv-expenses", headers=h, json={
        "period": per, "category": "rent", "amount": 1, "spent_on": "2031-03-30"}).status_code == 422
    # Nothing owed before they started.
    assert client.post("/api/v1/admin/hv-expenses", headers=h, json={
        "period": "2031-01", "category": "salary", "employee_id": e["id"], "amount": 1, "spent_on": "2031-01-30"}).status_code == 409
    r = client.post("/api/v1/admin/hv-expenses", headers=h, json={
        "period": per, "category": "salary", "employee_id": e["id"], "amount": 100000, "spent_on": "2031-03-15", "method": "mtn"})
    assert r.status_code == 201, r.text[:200]
    part = r.json()["data"]
    # Over the salary is refused; the rest is paid by "pay salaries".
    assert client.post("/api/v1/admin/hv-expenses", headers=h, json={
        "period": per, "category": "salary", "employee_id": e["id"], "amount": 250000, "spent_on": "2031-03-30"}).status_code == 409
    r = client.post("/api/v1/admin/hv-expenses/pay-salaries", headers=h, json={"period": per, "spent_on": "2031-03-30", "method": "bank"})
    assert r.status_code == 200 and r.json()["data"]["total"] >= 200000
    r = client.post("/api/v1/admin/hv-expenses", headers=h, json={
        "period": per, "category": "rent", "description": "Office rent", "amount": 150000, "spent_on": "2031-03-05"})
    assert r.status_code == 201
    rent = r.json()["data"]
    s = client.get(f"/api/v1/admin/hv-expenses/summary?period={per}", headers=h).json()["data"]
    me = [x for x in s["staff"] if x["employee_id"] == e["id"]][0]
    assert me == {"employee_id": e["id"], "name": "Test Employee", "owed": 300000, "paid": 300000, "status": "paid"}
    assert s["other"] >= 150000 and s["total"] == s["salaries"] + s["other"] and s["history"][-1]["period"] == per
    # Correcting a payment still can't go over the salary.
    assert client.patch(f"/api/v1/admin/hv-expenses/{part['id']}", headers=h, json={
        "period": per, "category": "salary", "employee_id": e["id"], "amount": 100001, "spent_on": "2031-03-15"}).status_code == 409
    assert client.patch(f"/api/v1/admin/hv-expenses/{rent['id']}", headers=h, json={
        "period": per, "category": "rent", "description": "Office rent", "amount": 160000, "spent_on": "2031-03-05"}).status_code == 200
    ids = [x["id"] for x in client.get(f"/api/v1/admin/hv-expenses?period={per}", headers=h).json()["data"]]
    assert part["id"] in ids and rent["id"] in ids
    # Someone already paid stays on record (only their leaving date is set).
    assert client.delete(f"/api/v1/admin/hv-employees/{e['id']}", headers=h).status_code == 409
    assert client.patch(f"/api/v1/admin/hv-employees/{e['id']}", headers=h, json={"end_date": "2031-03-31"}).status_code == 200
    assert client.post("/api/v1/admin/hv-expenses", headers=h, json={
        "period": "2031-04", "category": "salary", "employee_id": e["id"], "amount": 1, "spent_on": "2031-04-30"}).status_code == 409
    assert client.delete(f"/api/v1/admin/hv-expenses/{rent['id']}", headers=h).status_code == 200
    actions = {x["action"] for x in client.get("/api/v1/admin/audit", headers=h).json()["data"]}
    assert {"employee.create", "employee.edit", "expense.create", "expense.edit", "expense.delete"} <= actions


def test_hv_expenses_are_admin_only(client):
    _, owner = _company()
    access, _ = _tokens(client, owner)
    for path in ("/api/v1/admin/hv-employees", "/api/v1/admin/hv-expenses", "/api/v1/admin/hv-expenses/summary"):
        assert client.get(path, headers=auth(access)).status_code == 403
    assert client.post("/api/v1/admin/hv-employees", headers=auth(access), json={
        "name": "X", "monthly_salary": 1, "start_date": "2031-01-01"}).status_code == 403


# ── The accountant's activity, for the owner ─────────────────────────────────

def _staff_tokens(client, email):
    r = _login(client, email, "Staff-Pass-123")
    assert r.status_code == 200, r.text[:200]
    return r.json()["access_token"], r.json()["refresh_token"]


def _acc_events(client, access, uid):
    r = client.get(f"/api/v1/activity?user_id={uid}", headers=auth(access))
    assert r.status_code == 200, r.text[:200]
    return r.json()["data"]["items"]


def test_owner_sees_accountant_activity(client):
    _, owner = _company()
    access, _ = _tokens(client, owner)
    uid, email = _staff(client, access, role="accountant")
    acc, refresh = _staff_tokens(client, email)
    r = client.post("/api/v1/activity", headers=auth(acc), json={"events": [
        {"action": "page", "detail": {"path": "/expenses", "secret": "dropped"}},
        {"action": "download", "detail": {"file": "expenses_2026-11-27.xlsx"}},
        {"action": "login"},            # only the server records sign-ins
    ]})
    assert r.status_code == 200 and r.json()["saved"] == 2, r.text[:200]
    client.post("/api/v1/auth/logout", json={"refresh_token": refresh})
    items = _acc_events(client, access, uid)
    assert [i["action"] for i in items].count("login") == 1
    assert {"logout", "page", "download"} <= {i["action"] for i in items}
    page = next(i for i in items if i["action"] == "page")
    assert page["detail"] == {"path": "/expenses"}


def test_only_owner_of_that_company_reads_activity(client):
    _, owner = _company()
    access, _ = _tokens(client, owner)
    uid, email = _staff(client, access, role="accountant")
    acc, _ = _staff_tokens(client, email)
    cashier_id, cashier = _staff(client, access, role="cashier")
    cash, _ = _staff_tokens(client, cashier)
    # The accountant, a colleague and another company: no.
    assert client.get(f"/api/v1/activity?user_id={uid}", headers=auth(acc)).status_code == 403
    assert client.get(f"/api/v1/activity?user_id={uid}", headers=auth(cash)).status_code == 403
    _, other = _company()
    other_access, _ = _tokens(client, other)
    assert client.get(f"/api/v1/activity?user_id={uid}", headers=auth(other_access)).status_code == 404


def test_owner_sees_only_the_accountants_activity(client):
    # Everyone is recorded (for the platform admin), but a business sees
    # only its accountant's.
    _, owner = _company()
    access, _ = _tokens(client, owner)
    cashier_id, cashier = _staff(client, access, role="cashier")
    cash, _ = _staff_tokens(client, cashier)
    r = client.post("/api/v1/activity", headers=auth(cash), json={"events": [{"action": "page", "detail": {"path": "/sales"}}]})
    assert r.status_code == 200 and r.json()["saved"] == 1
    assert _acc_events(client, access, cashier_id) == []


# ── The system log, for the platform admin ──────────────────────────────────

def test_admin_reads_everyones_activity(client):
    _, owner = _company()
    access, _ = _tokens(client, owner)
    acc_id, acc_email = _staff(client, access, role="accountant")
    cash_id, cash_email = _staff(client, access, role="cashier")
    acc, _ = _staff_tokens(client, acc_email)
    cash, _ = _staff_tokens(client, cash_email)
    client.post("/api/v1/activity", headers=auth(acc), json={"events": [{"action": "download", "detail": {"file": "ledger.xlsx"}}]})
    client.post("/api/v1/activity", headers=auth(cash), json={"events": [{"action": "page", "detail": {"path": "/sales"}}]})
    assert _login(client, cash_email, "Wrong-Pass-999").status_code == 401

    h = _admin_h(client)
    r = client.get(f"/api/v1/admin/activity?user_id={acc_id}", headers=h)
    assert r.status_code == 200, r.text[:200]
    items = r.json()["data"]["items"]
    assert {"login", "download"} <= {i["action"] for i in items}
    assert all(i["user_email"] == acc_email and i["role"] == "accountant" for i in items)

    r = client.get(f"/api/v1/admin/activity?user_id={cash_id}&action=access", headers=h)
    assert {i["action"] for i in r.json()["data"]["items"]} == {"login", "login_failed"}

    r = client.get(f"/api/v1/admin/activity?role=accountant&q={acc_email}", headers=h)
    assert {i["user_id"] for i in r.json()["data"]["items"]} == {acc_id}

    r = client.get(f"/api/v1/admin/activity/people?q={cash_email}", headers=h)
    assert r.status_code == 200, r.text[:200]
    (row,) = r.json()["data"]["people"]
    assert row["user_id"] == cash_id and row["logins"] == 1 and row["failed"] == 1 and row["pages"] == 1


def test_admin_sign_in_is_in_the_system_log(client):
    email = _admin()
    h = auth(_tokens(client, email)[0])
    r = client.get(f"/api/v1/admin/activity?role=admin&q={email}", headers=h)
    items = r.json()["data"]["items"]
    assert [i["action"] for i in items] == ["login"] and items[0]["shop_id"] is None
    # The admin's own browsing isn't recorded (admin_audit has their changes).
    r = client.post("/api/v1/activity", headers=h, json={"events": [{"action": "page", "detail": {"path": "/admin"}}]})
    assert r.json()["saved"] == 0


def test_system_log_is_admin_only(client):
    _, owner = _company()
    access, _ = _tokens(client, owner)
    acc_id, acc_email = _staff(client, access, role="accountant")
    acc, _ = _staff_tokens(client, acc_email)
    for tok in (access, acc):
        assert client.get("/api/v1/admin/activity", headers=auth(tok)).status_code == 403
        assert client.get("/api/v1/admin/activity/people", headers=auth(tok)).status_code == 403
    assert client.get("/api/v1/admin/activity").status_code in (401, 403)


def test_changes_are_recorded_by_the_server(client):
    # The owner adds an employee (from any app): the admin sees the change.
    _, owner = _company()
    access, _ = _tokens(client, owner)
    _staff(client, access, role="cashier")
    h = _admin_h(client)
    r = client.get(f"/api/v1/admin/activity?user_id={_uid(owner)}&action=write", headers=h)
    items = r.json()["data"]["items"]
    assert items and items[0]["detail"]["service"] == "auth-service" and items[0]["detail"]["method"] == "POST"
    assert "password" not in str(items[0]["detail"].get("label", {}))
    # A browser can't send changes of its own any more (the server records them).
    acc_id, acc_email = _staff(client, access, role="accountant")
    acc, _ = _staff_tokens(client, acc_email)
    r = client.post("/api/v1/activity", headers=auth(acc), json={"events": [{"action": "write", "detail": {"method": "POST"}}]})
    assert r.json()["saved"] == 0


# ── Higoverse's own staff: tax clients and a read-only list of users ─────────

def _hv_staff(client, h, edit=True, tax=False):
    email = f"hv-{uuid.uuid4().hex[:8]}@sectest.example.com"
    r = client.post("/api/v1/admin/staff", headers=h, json={"name": " Test  Staff ", "email": email, "password": PASSWORD,
                                                            "can_edit_clients": edit, "can_record_tax_payments": tax})
    assert r.status_code == 201, r.text[:200]
    d = r.json()["data"]
    assert d["role"] == "hv_staff" and d["shop_id"] is None and d["name"] == "Test Staff"
    return d["id"], email


def test_admin_adds_many_staff_who_can_sign_in(client):
    h = _admin_h(client)
    for _ in range(3):
        _, email = _hv_staff(client, h)
        access, refresh = _tokens(client, email)
        assert client.post("/api/v1/auth/refresh", json={"refresh_token": refresh}).status_code == 200
        # They can't add others, and an email is used once.
        assert client.post("/api/v1/admin/staff", headers=auth(access), json={
            "name": "X", "email": f"x-{uuid.uuid4().hex[:6]}@sectest.example.com", "password": PASSWORD}).status_code == 403
        assert client.post("/api/v1/admin/staff", headers=h, json={
            "name": "X", "email": email.upper(), "password": PASSWORD}).status_code == 400
    assert client.post("/api/v1/admin/staff", headers=h, json={
        "name": "X", "email": "short@sectest.example.com", "password": "short"}).status_code == 422


def test_staff_tax_clients_without_fees(client):
    h = _admin_h(client)
    s = auth(_tokens(client, _hv_staff(client, h)[1])[0])
    url = "/api/v1/admin/tax-clients"
    c = client.post(url, headers=h, json={"name": "Fee client", "monthly_fee": 20000}).json()["data"]
    seen = next(x for x in client.get(url, headers=s).json()["data"] if x["id"] == c["id"])
    assert "monthly_fee" not in seen
    assert client.patch(f"{url}/{c['id']}", headers=s, json={"monthly_fee": 1}).status_code == 403
    # An empty fee is ignored, never clearing the agreed one.
    r = client.patch(f"{url}/{c['id']}", headers=s, json={"delegate": "Doe", "monthly_fee": None})
    assert r.status_code == 200 and "monthly_fee" not in r.json()["data"]
    now = next(x for x in client.get(url, headers=h).json()["data"] if x["id"] == c["id"])
    assert now["monthly_fee"] == 20000 and now["delegate"] == "Doe"
    r = client.post(url, headers=s, json={"name": "Added by staff"})
    assert r.status_code == 201 and "monthly_fee" not in r.json()["data"]
    assert client.post(url, headers=s, json={"name": "X", "monthly_fee": 5}).status_code == 403
    assert client.delete(f"{url}/{c['id']}", headers=s).status_code == 403
    assert client.post(f"{url}/import", headers=s, json={"rows": [{"name": "X"}]}).status_code == 403


def test_staff_reach_nothing_else_in_the_panel(client):
    """Every admin route, present and future, refuses staff unless listed here."""
    h = _admin_h(client)
    s = auth(_tokens(client, _hv_staff(client, h)[1])[0])
    assert client.get("/api/v1/admin/users", headers=s).status_code == 200
    allowed = {("GET", "/api/v1/admin/users"), ("GET", "/api/v1/admin/tax-clients"),
               ("POST", "/api/v1/admin/tax-clients"), ("PATCH", "/api/v1/admin/tax-clients/{client_id}"),
               ("GET", "/api/v1/admin/tax-done"), ("PUT", "/api/v1/admin/tax-clients/{client_id}/done"),
               ("POST", "/api/v1/admin/tax-payments"), ("GET", "/api/v1/admin/tax-payments/recent"),
               ("GET", "/api/v1/admin/hv-incomes"), ("POST", "/api/v1/admin/hv-incomes"),
               ("PATCH", "/api/v1/admin/hv-incomes/{income_id}"), ("DELETE", "/api/v1/admin/hv-incomes/{income_id}"),
               ("DELETE", "/api/v1/admin/hv-expenses/{exp_id}"), ("GET", "/api/v1/admin/hv-growth"),
               ("GET", "/api/v1/admin/hv-expenses"), ("POST", "/api/v1/admin/hv-expenses"),
               ("PATCH", "/api/v1/admin/hv-expenses/{exp_id}"), ("POST", "/api/v1/admin/hv-expenses/{exp_id}/files"),
               ("GET", "/api/v1/admin/hv-expense-files/{file_id}"), ("DELETE", "/api/v1/admin/hv-expense-files/{file_id}"),
               ("GET", "/api/v1/admin/hv-team"), ("GET", "/api/v1/admin/hv-notifications"),
               ("POST", "/api/v1/admin/hv-notifications"), ("POST", "/api/v1/admin/hv-notifications/read")}
    from app.api.v1 import admin, hv_expenses, hv_growth, hv_incomes, hv_notifications, tax_clients, tax_contracts, tax_done, tax_income, tax_stamps
    from app.api.v1.admin import require_admin
    checked = 0
    for mod in (admin, hv_expenses, hv_growth, hv_incomes, hv_notifications, tax_clients, tax_contracts, tax_done, tax_income, tax_stamps):
        for r in mod.router.routes:
            for m in r.methods - {"HEAD", "OPTIONS"}:
                if (m, "/api/v1/admin" + r.path) in allowed:
                    continue
                assert require_admin in [d.call for d in r.dependant.dependencies], (m, r.path)
                checked += 1
    assert checked > 35
    for path in ("stats", "insights", "audit", "shops", "activity", "hv-employees", "hv-expenses/summary", "tax-income", "tax-contracts"):
        assert client.get(f"/api/v1/admin/{path}", headers=s).status_code == 403, path


def test_staff_record_income_without_seeing_fees(client):
    h = _admin_h(client)
    s = auth(_tokens(client, _hv_staff(client, h, edit=False, tax=True)[1])[0])
    other = auth(_tokens(client, _hv_staff(client, h, edit=False, tax=True)[1])[0])
    c = client.post("/api/v1/admin/tax-clients", headers=h, json={"name": "Paying client", "monthly_fee": 30000}).json()["data"]
    r = client.post("/api/v1/admin/tax-contracts", headers=h, json={
        "client_id": c["id"], "client_name": "Paying client", "contract_date": "2026-01-01", "start_date": "2026-01-01", "monthly_fee": 30000})
    assert r.status_code == 201, r.text[:200]
    pay = {"client_id": c["id"], "period": "2026-02", "paid_on": "2026-02-27", "method": "mtn"}
    r = client.post("/api/v1/admin/tax-payments", headers=s, json={**pay, "amount": 10000, "reference": "MoMo 1"})
    assert r.status_code == 201, r.text[:200]
    # Over the fee: refused without naming the fee or what is left.
    r = client.post("/api/v1/admin/tax-payments", headers=s, json={**pay, "amount": 25000})
    assert r.status_code == 409 and "30,000" not in r.text and "20,000" not in r.text
    assert client.post("/api/v1/admin/tax-payments", headers=s, json={**pay, "amount": 20000}).status_code == 201
    r = client.post("/api/v1/admin/tax-payments", headers=s, json={**pay, "amount": 1})
    assert r.status_code == 409 and "paid in full" in r.text and "30,000" not in r.text
    # No contract yet for that month: nothing to receive.
    assert client.post("/api/v1/admin/tax-payments", headers=s, json={**pay, "period": "2025-12", "amount": 1}).status_code == 409
    # Each staff member lists their own; the admin lists everyone's.
    mine = client.get("/api/v1/admin/tax-payments/recent", headers=s).json()["data"]
    assert [p["amount"] for p in mine] == [20000, 10000] and mine[0]["client_name"] == "Paying client"
    assert client.get("/api/v1/admin/tax-payments/recent", headers=other).json()["data"] == []
    ids = {p["id"] for p in client.get("/api/v1/admin/tax-payments/recent", headers=h).json()["data"]}
    assert {p["id"] for p in mine} <= ids
    # Correcting, deleting and the income figures stay the admin's.
    pid = mine[0]["id"]
    assert client.patch(f"/api/v1/admin/tax-payments/{pid}", headers=s, json={**pay, "amount": 1}).status_code == 403
    assert client.delete(f"/api/v1/admin/tax-payments/{pid}", headers=s).status_code == 403
    for path in (f"tax-payments?client_id={c['id']}", f"tax-payments/balance?client_id={c['id']}&period=2026-02"):
        assert client.get(f"/api/v1/admin/{path}", headers=s).status_code == 403


def test_tax_payments_only_for_staff_the_admin_allowed(client):
    h = _admin_h(client)
    uid, email = _hv_staff(client, h)
    s = auth(_tokens(client, email)[0])
    c = client.post("/api/v1/admin/tax-clients", headers=h, json={"name": "Allowed client", "monthly_fee": 10000}).json()["data"]
    client.post("/api/v1/admin/tax-contracts", headers=h, json={
        "client_id": c["id"], "client_name": "Allowed client", "contract_date": "2026-01-01", "start_date": "2026-01-01", "monthly_fee": 10000})
    pay = {"client_id": c["id"], "period": "2026-03", "paid_on": "2026-03-20", "amount": 1000}
    assert client.post("/api/v1/admin/tax-payments", headers=s, json=pay).status_code == 403
    assert client.get("/api/v1/admin/tax-payments/recent", headers=s).status_code == 403
    r = client.patch(f"/api/v1/admin/users/{uid}", headers=h, json={"can_record_tax_payments": True})
    assert r.status_code == 200 and "income.tax" in r.json()["data"]["permissions"]
    assert "clients.edit" in r.json()["data"]["permissions"]   # the other permission stays
    assert client.post("/api/v1/admin/tax-payments", headers=s, json=pay).status_code == 201
    r = client.patch(f"/api/v1/admin/users/{uid}", headers=h, json={"can_record_tax_payments": False})
    assert r.json()["data"]["permissions"] == ["clients.edit"]
    assert client.post("/api/v1/admin/tax-payments", headers=s, json=pay).status_code == 403


def test_every_staff_member_records_daily_income(client):
    h = _admin_h(client)
    s = auth(_tokens(client, _hv_staff(client, h, edit=False)[1])[0])
    other = auth(_tokens(client, _hv_staff(client, h, edit=False)[1])[0])
    url = "/api/v1/admin/hv-incomes"
    r = client.post(url, headers=s, json={"received_on": "2026-04-03", "description": " Website  setup ", "payer": "Shop X",
                                          "amount": 45000, "method": "cash"})
    assert r.status_code == 201, r.text[:200]
    x = r.json()["data"]
    assert x["description"] == "Website setup" and x["period"] == "2026-04" and x["created_by_name"] == "Test Staff"
    for bad in ({"description": "", "amount": 1}, {"description": "X", "amount": 0}, {"description": "X", "amount": 1, "received_on": "2099-01-01"}):
        assert client.post(url, headers=s, json={"received_on": "2026-04-03", **bad}).status_code == 422, bad
    assert [i["id"] for i in client.get(f"{url}?month=2026-04", headers=s).json()["data"]] == [x["id"]]
    # The whole team sees it, without its notes.
    client.patch(f"{url}/{x['id']}", headers=s, json={"received_on": "2026-04-03", "description": "Website setup", "payer": "Shop X",
                                                      "amount": 45000, "method": "cash", "notes": "between us"})
    row = lambda who: next(i for i in client.get(f"{url}?month=2026-04", headers=who).json()["data"] if i["id"] == x["id"])  # noqa: E731
    assert row(other)["mine"] is False and row(other)["notes"] is None and row(other)["amount"] == 45000
    assert row(s)["mine"] is True and row(s)["notes"] == row(h)["notes"] == "between us"
    assert x["id"] in [i["id"] for i in client.get(f"{url}?month=2026-04", headers=h).json()["data"]]
    # It counts as income in the admin's monthly summary.
    before = client.get("/api/v1/admin/hv-expenses/summary?period=2026-04", headers=h).json()["data"]["income"]
    assert before >= 45000
    # Each corrects and deletes only their own; the admin any.
    body = {"received_on": "2026-04-03", "description": "Website setup", "amount": 47000}
    assert client.patch(f"{url}/{x['id']}", headers=other, json=body).status_code == 404
    assert client.patch(f"{url}/{x['id']}", json=body).status_code in (401, 403)
    assert client.patch(f"{url}/{x['id']}", headers=s, json={**body, "amount": 0}).status_code == 422
    r = client.patch(f"{url}/{x['id']}", headers=s, json=body)
    assert r.status_code == 200 and r.json()["data"]["amount"] == 47000 and r.json()["data"]["created_by"] == x["created_by"]
    told = [n["kind"] for n in client.get("/api/v1/admin/hv-notifications", headers=h).json()["data"]["items"]]
    assert "income_edit" in told
    body["amount"] = 50000
    assert client.delete(f"{url}/{x['id']}", headers=other).status_code == 404
    own = client.post(url, headers=s, json={**body, "description": "Typed twice"}).json()["data"]
    assert client.delete(f"{url}/{own['id']}").status_code in (401, 403)
    assert client.delete(f"{url}/{own['id']}", headers=s).status_code == 200
    assert client.delete(f"{url}/{own['id']}", headers=s).status_code == 404
    assert "income_own_deleted" in [n["kind"] for n in client.get("/api/v1/admin/hv-notifications", headers=h).json()["data"]["items"]]
    assert client.patch(f"{url}/{x['id']}", headers=h, json=body).json()["data"]["amount"] == 50000
    assert client.get("/api/v1/admin/hv-expenses/summary?period=2026-04", headers=h).json()["data"]["income"] == before + 5000
    assert client.delete(f"{url}/{x['id']}", headers=h).status_code == 200
    assert client.get(f"{url}?month=2026-04", headers=s).json()["data"] == []


def _docx(extra=(), main="word/document.xml"):
    import io
    import zipfile
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for part in ("[Content_Types].xml", main, *extra):
            z.writestr(part, "<x/>")
    return out.getvalue()


def test_staff_record_and_edit_their_own_expenses(client):
    h = _admin_h(client)
    s = auth(_tokens(client, _hv_staff(client, h, edit=False)[1])[0])
    other = auth(_tokens(client, _hv_staff(client, h, edit=False)[1])[0])
    url = "/api/v1/admin/hv-expenses"
    body = {"period": "2032-04", "category": "transport", "description": " Taxi  to RRA ", "amount": 5000, "spent_on": "2032-04-03", "method": "cash"}
    r = client.post(url, headers=s, json=body)
    assert r.status_code == 201, r.text[:200]
    x = r.json()["data"]
    assert x["description"] == "Taxi to RRA" and x["files"] == []
    # Salaries stay the admin's: not recorded, not turned into, not seen.
    e = client.post("/api/v1/admin/hv-employees", headers=h, json={
        "name": "Paid person", "monthly_salary": 100000, "start_date": "2032-01-01"}).json()["data"]
    salary = {**body, "category": "salary", "employee_id": e["id"]}
    assert client.post(url, headers=s, json=salary).status_code == 403
    assert client.patch(f"{url}/{x['id']}", headers=s, json=salary).status_code == 403
    paid = client.post(url, headers=h, json=salary).json()["data"]
    assert client.patch(f"{url}/{paid['id']}", headers=s, json=body).status_code == 404
    # Everyone lists the team's, never a salary; each edits only their own.
    lists = lambda who: [i["id"] for i in client.get(f"{url}?period=2032-04", headers=who).json()["data"]]  # noqa: E731
    assert lists(s) == lists(other) == [x["id"]] and {x["id"], paid["id"]} <= set(lists(h))
    r = client.patch(f"{url}/{x['id']}", headers=s, json={**body, "amount": 6000})
    assert r.status_code == 200 and r.json()["data"]["amount"] == 6000
    assert client.patch(f"{url}/{x['id']}", headers=other, json=body).status_code == 404
    for not_mine in (x, paid):   # a colleague's, a salary
        assert client.delete(f"{url}/{not_mine['id']}", headers=other).status_code == 404
    assert client.get(f"{url}/summary?period=2032-04", headers=h).json()["data"]["other"] == 6000
    assert client.delete(f"{url}/{x['id']}", headers=s).status_code == 200
    assert lists(s) == [] and paid["id"] in lists(h)
    assert "expense_own_deleted" in [n["kind"] for n in client.get("/api/v1/admin/hv-notifications", headers=h).json()["data"]["items"]]


def test_word_documents_on_an_expense(client):
    h = _admin_h(client)
    s = auth(_tokens(client, _hv_staff(client, h, edit=False)[1])[0])
    other = auth(_tokens(client, _hv_staff(client, h, edit=False)[1])[0])
    url = "/api/v1/admin/hv-expenses"
    x = client.post(url, headers=s, json={"period": "2032-05", "category": "other", "description": "Chairs", "amount": 1,
                                          "spent_on": "2032-05-03"}).json()["data"]
    files = f"{url}/{x['id']}/files"
    send = lambda who, name, data: client.post(files, headers=who, params={"name": name}, content=data)  # noqa: E731
    doc = _docx()
    r = send(s, "..\\dir/Facture n°1 – chaises.docx", doc)
    assert r.status_code == 201, r.text[:200]
    f = r.json()["data"]
    assert f == {"id": f["id"], "name": "Facture n°1 – chaises.docx", "size": len(doc)}
    # Only real Word documents, without macros, up to 10 MB.
    assert send(s, "a.pdf", doc).status_code == 422
    assert send(s, "a.docx", b"%PDF-1.7 not word").status_code == 422
    assert send(s, "a.docx", b"").status_code == 422
    assert send(s, "a.docx", _docx(main="xl/workbook.xml")).status_code == 422
    assert send(s, "a.docx", _docx(extra=["word/vbaProject.bin"])).status_code == 422
    assert send(s, "a.docx", b"x" * (10 * 1024 * 1024 + 1)).status_code == 413
    assert client.post(files, params={"name": "a.docx"}, content=doc).status_code in (401, 403)
    # Whoever recorded the expense and the admin open it; colleagues only see there is one.
    row = lambda who: next(i for i in client.get(f"{url}?period=2032-05", headers=who).json()["data"] if i["id"] == x["id"])  # noqa: E731
    assert row(other)["files"] == [] and row(other)["file_count"] == 1 and not row(other)["mine"]
    assert row(s)["files"] == [f] and row(s)["mine"] and row(s)["created_by_name"] == "Test Staff"
    one = f"/api/v1/admin/hv-expense-files/{f['id']}"
    for who in (s, h):
        r = client.get(one, headers=who)
        assert r.status_code == 200 and r.content == doc
        assert r.headers["content-disposition"].startswith("attachment") and r.headers["x-content-type-options"] == "nosniff"
    assert send(other, "a.docx", doc).status_code == 404
    assert client.get(one, headers=other).status_code == 404
    assert client.delete(one, headers=other).status_code == 404
    # Five at most.
    assert [send(s, f"{i}.docx", doc).status_code for i in range(5)] == [201, 201, 201, 201, 409]
    # Listed with the expense, still there after an edit, and removable.
    r = client.patch(f"{url}/{x['id']}", headers=s, json={"period": "2032-05", "category": "other", "description": "Chairs",
                                                          "amount": 2, "spent_on": "2032-05-03"})
    assert len(r.json()["data"]["files"]) == 5
    assert client.delete(one, headers=s).status_code == 200
    left = next(i for i in client.get(f"{url}?period=2032-05", headers=h).json()["data"] if i["id"] == x["id"])["files"]
    assert len(left) == 4 and f["id"] not in [i["id"] for i in left]
    # Deleting the expense takes its documents with it.
    assert client.delete(f"{url}/{x['id']}", headers=h).status_code == 200
    assert client.get(f"/api/v1/admin/hv-expense-files/{left[0]['id']}", headers=h).status_code == 404
    actions = {a["action"] for a in client.get("/api/v1/admin/audit", headers=h).json()["data"]}
    assert {"expense.attach", "expense.detach"} <= actions


def test_daily_growth_without_salaries_or_tax_payments(client):
    from datetime import datetime, timedelta, timezone
    h = _admin_h(client)
    s = auth(_tokens(client, _hv_staff(client, h, edit=False)[1])[0])
    base = "/api/v1/admin"
    day = datetime.now(timezone(timedelta(hours=2))).date()
    grow = lambda who, n=30: client.get(f"{base}/hv-growth?days={n}", headers=who).json()["data"]  # noqa: E731
    was = grow(s)
    assert len(was["days"]) == 30 and was["days"][-1]["day"] == day.isoformat()
    d, m = day.isoformat(), day.strftime("%Y-%m")
    client.post(f"{base}/hv-incomes", headers=s, json={"received_on": d, "description": "Grow", "amount": 9000})
    client.post(f"{base}/hv-expenses", headers=s, json={"period": m, "category": "other", "description": "Grow", "amount": 2500, "spent_on": d})
    # Neither a salary nor what a tax client paid moves the figures.
    e = client.post(f"{base}/hv-employees", headers=h, json={"name": "Grow person", "monthly_salary": 70000, "start_date": "2026-01-01"}).json()["data"]
    assert client.post(f"{base}/hv-expenses", headers=h, json={"period": m, "category": "salary", "employee_id": e["id"], "amount": 70000, "spent_on": d}).status_code == 201
    c = client.post(f"{base}/tax-clients", headers=h, json={"name": "Grow Ltd", "monthly_fee": 30000}).json()["data"]
    client.post(f"{base}/tax-contracts", headers=h, json={"client_id": c["id"], "client_name": "Grow Ltd", "contract_date": "2026-01-01",
                                                          "start_date": "2026-01-01", "monthly_fee": 30000})
    assert client.post(f"{base}/tax-payments", headers=h, json={"client_id": c["id"], "period": m, "amount": 30000, "paid_on": d}).status_code == 201
    now = grow(s)
    assert now["days"][-1]["income"] - was["days"][-1]["income"] == 9000 and now["days"][-1]["expenses"] - was["days"][-1]["expenses"] == 2500
    assert now["month"]["income"] - was["month"]["income"] == 9000 and now["month"]["expenses"] - was["month"]["expenses"] == 2500
    assert now == grow(h) and len(grow(s, 90)["days"]) == 90
    assert client.get(f"{base}/hv-growth?days=5000", headers=s).status_code == 422
    assert client.get(f"{base}/hv-growth").status_code in (401, 403)


def test_staff_are_told_what_colleagues_do(client):
    """Everyone hears about tax clients; money is told to the admins only,
    and to whoever recorded it when it was corrected. Never an amount."""
    h = _admin_h(client)
    a_id, a_mail = _hv_staff(client, h)
    b_id, b_mail = _hv_staff(client, h)
    a, b = auth(_tokens(client, a_mail)[0]), auth(_tokens(client, b_mail)[0])
    base = "/api/v1/admin"
    bell = lambda who: client.get(f"{base}/hv-notifications", headers=who).json()["data"]  # noqa: E731
    lines = lambda who: [(n["kind"], n["text"], n["count"]) for n in bell(who)["items"]]  # noqa: E731
    c = client.post(f"{base}/tax-clients", headers=a, json={"name": "Bell One"}).json()["data"]
    client.post(f"{base}/tax-clients", headers=a, json={"name": "Bell Two"})
    assert lines(b) == [("client_new", "Bell Two", 2)] and bell(b)["unread"] == 1   # together in one line
    assert lines(a) == []                                                          # never what you did yourself
    client.patch(f"{base}/tax-clients/{c['id']}", headers=h, json={"monthly_fee": 77000})
    assert "client_edit" not in [k for k, *_ in lines(a)]                          # a fee isn't announced
    client.patch(f"{base}/tax-clients/{c['id']}", headers=h, json={"delegate": "Doe"})
    assert lines(a) == [("client_edit", "Bell One", 1)]
    # Money: the admins, and the one who recorded it.
    x = client.post(f"{base}/hv-expenses", headers=a, json={"period": "2032-07", "category": "other", "description": "Bell taxi",
                                                             "amount": 123456, "spent_on": "2032-07-01"}).json()["data"]
    client.post(f"{base}/hv-incomes", headers=a, json={"received_on": "2026-07-01", "description": "Bell job", "amount": 654321})
    assert not {"expense_new", "income_new"} & {k for k, *_ in lines(b)}
    told = bell(h)["items"]
    assert ("expense_new", "Bell taxi") in [(n["kind"], n["text"]) for n in told] and "123456" not in str(told) and "654321" not in str(told)
    assert client.delete(f"{base}/hv-expenses/{x['id']}", headers=h).status_code == 200
    assert lines(a)[0] == ("expense_deleted", "Bell taxi", 1)
    # Reading is each person's own.
    assert client.post(f"{base}/hv-notifications/read", headers=b, json={"ids": [n["id"] for n in bell(a)["items"]]}).json()["data"]["read"] == 0
    assert client.post(f"{base}/hv-notifications/read", headers=a, json={}).json()["data"]["read"] == 2
    assert bell(a)["unread"] == 0 and bell(b)["unread"] == 2   # new clients, one edited
    # Someone notified can still be deleted.
    assert client.delete(f"{base}/users/{b_id}", headers=h).status_code == 200


def test_marked_taxes_reach_colleagues_live(client):
    """Each finished tax keeps who finished it; colleagues hear about it, and
    their open panels get the new state itself, without any figure."""
    import json as _json
    import time as _time

    import psycopg2
    h = _admin_h(client)
    _, a_mail = _hv_staff(client, h)
    _, b_mail = _hv_staff(client, h)
    a, b = auth(_tokens(client, a_mail)[0]), auth(_tokens(client, b_mail)[0])
    base, month = "/api/v1/admin", "2026-11"
    c = client.post(f"{base}/tax-clients", headers=h, json={"name": "Live Ltd", "tax_types": ["vat", "paye"], "monthly_fee": 91000}).json()["data"]
    client.post(f"{base}/hv-notifications/read", headers=b, json={})
    live = psycopg2.connect(os.environ["SHOP_DB_URL"])
    live.autocommit = True
    live.cursor().execute("LISTEN hgv_events")
    put = lambda who, **k: client.put(f"{base}/tax-clients/{c['id']}/done", headers=who, json={"month": month, **k}).json()["data"]  # noqa: E731
    first = put(a, done=True, tax="vat")
    second = put(b, done=True, tax="paye")
    assert second["complete"] and second["marks"]["vat"] == first["marks"]["vat"]      # still the first person's
    assert set(second["marks"]) == {"vat", "paye"} and second["marks"]["vat"]["at"] != second["marks"]["paye"]["at"]
    assert put(a, done=False, tax="vat")["marks"].keys() == {"paye"}
    news = lambda who: [(n["kind"], n["text"]) for n in client.get(f"{base}/hv-notifications", headers=who).json()["data"]["items"] if "Live Ltd (" in (n["text"] or "")]  # noqa: E731
    assert news(b) == [("client_reopen", f"Live Ltd ({month})"), ("tax_marked", f"vat\nLive Ltd ({month})")]
    assert news(a) == [("client_done", f"Live Ltd ({month})")]
    _time.sleep(0.2)
    live.poll()
    got = [m for m in (_json.loads(n.payload) for n in live.notifies) if m["type"] == "tax.done"]
    live.close()
    assert [(m["shop_id"], m["data"]["added"], m["data"]["removed"], m["data"]["complete"]) for m in got] == [
        ("@platform", ["vat"], [], False), ("@platform", ["paye"], [], True), ("@platform", [], ["vat"], False)]
    assert "91000" not in str(got) and got[0]["data"]["client_id"] == c["id"]


def test_notices_between_colleagues(client):
    h = _admin_h(client)
    a_id, a_mail = _hv_staff(client, h)
    b_id, b_mail = _hv_staff(client, h)
    a, b = auth(_tokens(client, a_mail)[0]), auth(_tokens(client, b_mail)[0])
    url = "/api/v1/admin/hv-notifications"
    got = lambda who: [n["text"] for n in client.get(url, headers=who).json()["data"]["items"] if n["kind"] == "notice"]  # noqa: E731
    assert client.post(url, headers=a, json={"text": " Meeting at 9 "}).status_code == 201
    assert got(b) == ["Meeting at 9"] and "Meeting at 9" in got(h) and got(a) == []
    assert client.post(url, headers=a, json={"text": "Only you", "to": [b_id]}).json()["data"]["sent"] == 1
    assert got(b) == ["Only you", "Meeting at 9"] and "Only you" not in got(h)
    _, owner = _company()
    o = auth(_tokens(client, owner)[0])
    owner_id = _uid(owner)
    for bad in ({"text": "  "}, {"text": "x" * 1001}, {"text": "x", "to": []}, {"text": "x", "to": [a_id]}, {"text": "x", "to": [str(owner_id)]}):
        assert client.post(url, headers=a, json=bad).status_code == 422, str(bad)[:60]
    # The team lists Higoverse's active people only, and companies reach none of it.
    team = {m["id"]: m for m in client.get("/api/v1/admin/hv-team", headers=a).json()["data"]}
    assert {a_id, b_id} <= set(team) and str(owner_id) not in team and "email" not in team[a_id]
    for path in ("hv-team", "hv-notifications"):
        assert client.get(f"/api/v1/admin/{path}", headers=o).status_code == 403
    assert client.post(url, headers=o, json={"text": "x"}).status_code == 403


def test_staff_turned_off_or_deleted_lose_access(client):
    h = _admin_h(client)
    uid, email = _hv_staff(client, h)
    s = auth(_tokens(client, email)[0])
    assert client.patch(f"/api/v1/admin/users/{uid}/toggle", headers=h).status_code == 200
    assert client.get("/api/v1/admin/tax-clients", headers=s).status_code == 403   # at once
    assert _login(client, email).status_code == 403
    # Never turned into a company's person, nor the other way round.
    assert client.patch(f"/api/v1/admin/users/{uid}/role", headers=h, json={"role": "owner"}).status_code == 400
    assert client.delete(f"/api/v1/admin/users/{uid}", headers=h).status_code == 200
    assert _login(client, email).status_code == 401


def test_staff_can_use_two_step_sign_in(client):
    h = _admin_h(client)
    _, email = _hv_staff(client, h)
    _enable(client, email)
    assert _login(client, email).json().get("mfa_required") is True


# ── The taxes of each client, and Higoverse people's own profile ─────────────

def test_tax_types_of_a_client(client):
    h = _admin_h(client)
    s = auth(_tokens(client, _hv_staff(client, h)[1])[0])
    url = "/api/v1/admin/tax-clients"
    r = client.post(url, headers=s, json={"name": "Taxes", "tax_types": ["PAYE", "vat", " Gaming  tax ", "vat", "gaming tax", ""]})
    assert r.status_code == 201, r.text[:200]
    c = r.json()["data"]
    assert c["tax_types"] == ["vat", "paye", "Gaming tax"]
    # Editing something else keeps them; an empty list clears them.
    r = client.patch(f"{url}/{c['id']}", headers=s, json={"delegate": "Doe"})
    assert r.json()["data"]["tax_types"] == ["vat", "paye", "Gaming tax"]
    r = client.patch(f"{url}/{c['id']}", headers=h, json={"tax_types": []})
    assert r.json()["data"]["tax_types"] == []
    assert client.post(url, headers=h, json={"name": "Old"}).json()["data"]["tax_types"] == []
    assert client.post(url, headers=h, json={"name": "X", "tax_types": ["y" * 61]}).status_code == 422


def test_registered_taxes_of_a_company(client):
    """The platform admin lists them, the company's accountant reads them,
    nobody in the company can change them and the public can't see them."""
    h = _admin_h(client)
    sid = client.get("/api/v1/admin/shops", headers=h).json()["data"][0]["id"]
    url = f"/api/v1/admin/shops/{sid}"
    r = client.patch(url, headers=h, json={"tax_types": ["PAYE", "vat", " Gaming  tax ", "vat"]})
    assert r.status_code == 200 and r.json()["data"]["tax_types"] == ["vat", "paye", "Gaming tax"], r.text[:200]
    # Editing something else keeps them.
    assert client.patch(url, headers=h, json={"description": "x"}).json()["data"]["tax_types"] == ["vat", "paye", "Gaming tax"]
    assert client.patch(url, headers=h, json={"tax_types": ["y" * 61]}).status_code == 422
    # Start and closing dates, only for the taxes it has now.
    dates = {"VAT": {"start": "2026-03-27", "end": None}, "cit": {"start": "2026-01-01"}, "paye": {"start": "", "end": ""}}
    r = client.patch(url, headers=h, json={"tax_dates": dates})
    assert r.json()["data"]["tax_dates"] == {"vat": {"start": "2026-03-27", "end": None}}, r.text[:300]
    for bad in ({"start": "27/03/2026"}, {"start": "2026-03-27", "end": "2026-03-01"}):
        assert client.patch(url, headers=h, json={"tax_dates": {"vat": bad}}).status_code == 422
    people = {}
    for role in ("accountant", "manager"):
        email = f"tax-{role}-{uuid.uuid4().hex[:8]}@example.com"
        r = client.post("/api/v1/admin/users", headers=h, json={"shop_id": sid, "email": email, "password": "Str0ng-pass-1", "name": "T", "role": role})
        assert r.status_code in (200, 201), r.text[:200]
        people[role] = auth(_login(client, email, "Str0ng-pass-1").json()["access_token"])
    assert client.get("/api/v1/shop", headers=people["accountant"]).json()["data"]["tax_types"] == ["vat", "paye", "Gaming tax"]
    assert client.get("/api/v1/shop", headers=people["accountant"]).json()["data"]["tax_dates"]["vat"]["start"] == "2026-03-27"
    client.put("/api/v1/shop", headers=people["manager"], json={"tax_types": [], "tax_dates": {}})
    assert client.get("/api/v1/shop", headers=people["manager"]).json()["data"]["tax_types"] == ["vat", "paye", "Gaming tax"]
    assert client.patch(url, headers=people["manager"], json={"tax_types": []}).status_code == 403
    assert "tax_" not in client.get(f"/api/v1/shops/{sid}").text
    assert client.patch(url, headers=h, json={"tax_types": []}).json()["data"]["tax_types"] == []


def test_staff_set_their_own_profile(client):
    h = _admin_h(client)
    uid, email = _hv_staff(client, h)
    s = auth(_tokens(client, email)[0])
    url = "/api/v1/admin/profile"
    assert client.get(url, headers=s).json()["data"]["phone"] is None
    photo = "data:image/jpeg;base64,/9j/4AAQ"
    r = client.put(url, headers=s, json={"name": " New  Name ", "job_title": "Tax officer", "phone": "0788 123 456",
                                         "photo": photo, "email": "other@sectest.example.com", "role": "admin"})
    assert r.status_code == 200, r.text[:200]
    # Never their email or role.
    assert r.json()["data"] == {"name": "New Name", "email": email, "role": "hv_staff", "job_title": "Tax officer",
                                "phone": "+250788123456", "photo": photo}
    # Only what is sent changes.
    r = client.put(url, headers=s, json={"job_title": ""})
    assert r.json()["data"]["job_title"] is None and r.json()["data"]["photo"] == photo
    for bad in ({"name": " "}, {"phone": "12"}, {"photo": "data:image/svg+xml;base64,AAAA"}, {"photo": "https://example.com/x.jpg"}):
        assert client.put(url, headers=s, json=bad).status_code == 422, bad
    row = next(u for u in client.get("/api/v1/admin/users", headers=h).json()["data"] if u["id"] == uid)
    assert row["phone"] == "+250788123456" and row["photo"] == photo and row["name"] == "New Name"
    _, owner = _company()
    assert client.get(url, headers=auth(_tokens(client, owner)[0])).status_code == 403
    # An employee with a profile can still be deleted.
    assert client.delete(f"/api/v1/admin/users/{uid}", headers=h).status_code == 200


def test_an_employee_who_signed_in_can_be_removed(client):
    """It failed with a server error: their sessions still pointed at them."""
    _, owner = _company()
    h = auth(_tokens(client, owner)[0])
    emp, emp_email = _staff(client, _tokens(client, owner)[0])
    _staff_tokens(client, emp_email)
    r = client.delete(f"/api/v1/team/{emp}", headers=h)
    assert r.status_code == 200, r.text[:200]
    assert client.delete(f"/api/v1/team/{emp}", headers=h).status_code == 404


def test_reset_email_survives_a_dropped_connection(client, monkeypatch):
    import smtplib
    from app.utils import email
    sent, calls = [], []

    class Server:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def sendmail(self, *a): sent.append(a)

    def flaky():
        calls.append(1)
        if len(calls) < 3:
            raise smtplib.SMTPServerDisconnected("Connection unexpectedly closed")
        return Server()

    monkeypatch.setattr(email.settings, "SMTP_USER", "x@sectest.example.com")
    monkeypatch.setattr(email.settings, "SMTP_PASS", "x")
    monkeypatch.setattr(email.time, "sleep", lambda s: None)
    monkeypatch.setattr(email, "_connect", flaky)
    email.send_otp_email("y@sectest.example.com", "123456")
    assert len(sent) == 1 and len(calls) == 3

    # A refused password is not tried again.
    def refused():
        calls.append(1)
        raise smtplib.SMTPAuthenticationError(535, b"no")
    calls.clear()
    monkeypatch.setattr(email, "_connect", refused)
    with pytest.raises(smtplib.SMTPAuthenticationError):
        email.send_otp_email("y@sectest.example.com", "123456")
    assert len(calls) == 1


def test_tax_work_done_by_month(client):
    from datetime import datetime, timezone
    h = _admin_h(client)
    s = auth(_tokens(client, _hv_staff(client, h)[1])[0])
    month = datetime.now(timezone.utc).strftime("%Y-%m")
    base = "/api/v1/admin/tax-clients"
    cid = client.post(base, headers=s, json={"name": "Work", "tax_types": ["vat", "paye"]}).json()["data"]["id"]

    def put(head=s, **b):
        return client.put(f"{base}/{cid}/done", headers=head, json={"month": month, **b})

    def row(m=month):
        return next((d for d in client.get(f"/api/v1/admin/tax-done?month={m}", headers=s).json()["data"] if d["client_id"] == cid), None)

    assert row() is None
    d = put(done=True, tax="vat").json()["data"]
    assert d["taxes"] == ["vat"] and d["complete"] is False and d["by"] == "Test Staff"
    assert put(done=True, tax="paye").json()["data"]["complete"] is True    # the last one finishes it
    back = put(done=False, tax="vat").json()["data"]
    assert back | {"at": 0, "marks": 0} == d | {"taxes": ["paye"], "at": 0, "marks": 0} and set(back["marks"]) == {"paye"}
    d = put(head=h, done=True).json()["data"]                              # the whole client at once
    assert d["complete"] and d["taxes"] == ["vat", "paye"]
    assert row("2020-01") is None                                          # other months untouched
    # A new tax to file reopens this month; other edits don't.
    client.patch(f"{base}/{cid}", headers=s, json={"notes": "x"})
    assert row()["complete"] is True
    client.patch(f"{base}/{cid}", headers=s, json={"tax_types": ["vat", "paye", "cit"]})
    assert row()["complete"] is False and row()["taxes"] == ["vat", "paye"]
    assert put(done=False).json()["data"]["taxes"] == []
    assert put(done=True, tax="excise").status_code == 422
    assert client.put(f"{base}/{cid}/done", headers=s, json={"month": "2026-13", "done": True}).status_code == 422
    _, owner = _company()
    o = auth(_tokens(client, owner)[0])
    assert put(head=o, done=True).status_code == 403
    assert client.get(f"/api/v1/admin/tax-done?month={month}", headers=o).status_code == 403
    # Deleting the client takes its marks along.
    assert client.delete(f"{base}/{cid}", headers=h).status_code == 200
    assert row() is None


def test_only_allowed_staff_edit_tax_clients(client):
    h = _admin_h(client)
    uid, email = _hv_staff(client, h, edit=False)
    s = auth(_tokens(client, email)[0])
    base = "/api/v1/admin/tax-clients"
    cid = client.post(base, headers=s, json={"name": "Guarded", "tax_types": ["vat"]}).json()["data"]["id"]

    def edit():
        return client.patch(f"{base}/{cid}", headers=s, json={"delegate": uuid.uuid4().hex}).status_code

    assert edit() == 403
    # Marking taxes done is their work, not an edit.
    assert client.put(f"{base}/{cid}/done", headers=s, json={"month": "2026-12", "done": True}).status_code == 200
    # Nobody gives it to themselves.
    url = f"/api/v1/admin/users/{uid}"
    assert client.patch(url, headers=s, json={"can_edit_clients": True}).status_code == 403
    client.put("/api/v1/admin/profile", headers=s, json={"name": "A", "permissions": ["clients.edit"], "can_edit_clients": True})
    assert edit() == 403
    # The admin gives it and takes it back: at once, without signing in again.
    r = client.patch(url, headers=h, json={"can_edit_clients": True})
    assert r.status_code == 200 and r.json()["data"]["permissions"] == ["clients.edit"]
    assert edit() == 200
    client.patch(url, headers=h, json={"name": "Renamed"})
    assert edit() == 200
    assert client.patch(url, headers=h, json={"can_edit_clients": False}).json()["data"]["permissions"] == []
    assert edit() == 403
    _, owner = _company()
    oid = next(u["id"] for u in client.get("/api/v1/admin/users", headers=h).json()["data"] if u["email"] == owner)
    assert client.patch(f"/api/v1/admin/users/{oid}", headers=h, json={"can_edit_clients": True}).status_code == 422
