"""The system log, recorded by the server: every change anyone makes.

An ASGI middleware that notes, after the reply has gone out, each change
made with a signed-in account (POST/PUT/PATCH/DELETE), each change refused
(403) and each export (GET of a PDF/Excel/Word file) into `staff_activity`
(authdb), the table the platform admin's System logs reads. Whatever the
person used — the web app, the phone app or the API itself — it is recorded.

What is kept: who, when, the page/record (path with ids), the method, the
reply's status, the names of the fields sent, and a few words that name the
record (its name, plate, reference…). Money amounts are not copied.

Each change saved is also announced to the open apps of that business
("changed", with the service's name and nothing else), so their pages load
again at once: see app/realtime.py in sale-service.

Never slows or fails a request: the write happens after the reply is sent,
and any error is only logged.

The same file lives in every service (backend/*/app/core/activity_log.py);
keep the copies identical.
"""
import json
import logging
import os
import re
import uuid
from datetime import datetime, timezone

import anyio
from jose import JWTError, jwt
from app.core.config import settings

logger = logging.getLogger("activity-log")

_WRITE = {"POST", "PUT", "PATCH", "DELETE"}
# Chatter that isn't anyone's doing: sessions, presence, typing, read marks,
# the browser's own activity reports and the live-updates socket.
_SKIP = re.compile(
    r"/(auth/(login|refresh|logout|change-password|forgot|reset)|activity$|heartbeat|presence|typing|live\b|ws\b)"
    r"|/read$|/seen$|chat/devices|chat/attachments"
)
_EXPORT = re.compile(r"(export|download|pdf|excel|xlsx|docx|word|csv|print)", re.I)
# Fields that name a record, shown beside the change. Never amounts.
_LABEL_KEYS = (
    "name", "title", "plate", "plate_number", "reference", "ref", "code", "invoice_number", "invoice_no",
    "receipt_number", "number", "doc_code", "product_name", "customer_name", "client_name", "supplier_name",
    "email", "role", "category", "status", "description",
)
_MAX_BODY = 64 * 1024
_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)

_engine = None


def _auth_db_url() -> str:
    """authdb on the same server, with the service's own account (services
    on shopdb have no setting of their own for it)."""
    if os.getenv("AUTH_DB_URL"):
        return os.getenv("AUTH_DB_URL", "")
    url = getattr(settings, "DATABASE_URL", "") or os.getenv("DATABASE_URL", "")
    return re.sub(r"/[^/?]+(\?.*)?$", lambda m: "/authdb" + (m.group(1) or ""), url) if url else ""


def _get_engine():
    global _engine
    if _engine is None:
        url = _auth_db_url()
        if not url:
            return None
        # Imported here: a missing database driver must never stop a service starting.
        from sqlalchemy import create_engine
        from sqlalchemy.pool import NullPool
        _engine = create_engine(url, poolclass=NullPool)
    return _engine


def _who(headers: dict) -> dict | None:
    auth = headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        return None
    alg = getattr(settings, "AUTH_SERVICE_ALGORITHM", None) or getattr(settings, "ALGORITHM", "HS256")
    try:
        p = jwt.decode(auth[7:].strip(), settings.SECRET_KEY, algorithms=[alg])
    except JWTError:
        return None
    if not p.get("sub") or p.get("type") not in (None, "access"):
        return None
    return p


def _labels(*bodies) -> tuple[dict, list[str]]:
    """A few words naming the record, and the names of the fields sent."""
    label: dict = {}
    fields: list[str] = []
    for i, b in enumerate(bodies):
        if isinstance(b, dict) and isinstance(b.get("data"), dict):
            b = b["data"]
        if not isinstance(b, dict):
            continue
        if i == 0:
            fields = [k for k in b.keys() if isinstance(k, str)][:30]
        for k in _LABEL_KEYS:
            v = b.get(k)
            if k not in label and isinstance(v, (str, int)) and not isinstance(v, bool) and str(v).strip():
                label[k] = str(v)[:80]
        if len(label) >= 4:
            break
    return dict(list(label.items())[:4]), fields


def _json(raw: bytes):
    if not raw or len(raw) >= _MAX_BODY:
        return None
    try:
        return json.loads(raw)
    except ValueError:
        return None


def _write_row(row: dict) -> None:
    try:
        eng = _get_engine()
    except Exception:
        logger.exception("activity log: no database")
        return
    if eng is None:
        return
    try:
        from sqlalchemy import text
        with eng.begin() as conn:
            conn.execute(text(
                "INSERT INTO staff_activity (id, at, shop_id, user_id, role, action, detail, ip, device) "
                "VALUES (:id, :at, :shop_id, :user_id, :role, :action, CAST(:detail AS JSON), :ip, :device)"
            ), row)
    except Exception:
        logger.exception("activity log: could not record %s", row.get("action"))


# The live-updates channel (app/core/events.py) and the room of the platform's
# own team, who belong to no business.
_CHANNEL = "hgv_events"
PLATFORM_ROOM = "@platform"
_live_engine = None


def _announce(shop_id: str | None, service: str) -> None:
    """Tell the business's open pages that something was saved. Sent on
    shopdb, where sale-service listens. Best effort."""
    global _live_engine
    area = service.removesuffix("-service")
    rooms = [str(shop_id)] if shop_id else []
    if area == "auth" or not rooms:
        rooms.append(PLATFORM_ROOM)
    try:
        from sqlalchemy import create_engine, text
        if _live_engine is None:
            url = os.getenv("SHOP_DB_URL") or re.sub(r"/[^/?]+(\?.*)?$", lambda m: "/shopdb" + (m.group(1) or ""), _auth_db_url())
            if not url:
                return
            from sqlalchemy.pool import NullPool
            _live_engine = create_engine(url, poolclass=NullPool)
        with _live_engine.begin() as conn:
            for room in rooms:
                conn.execute(text("SELECT pg_notify(:c, :p)"),
                             {"c": _CHANNEL, "p": json.dumps({"type": "changed", "shop_id": room, "data": {"area": area}})})
    except Exception:
        logger.exception("live updates: could not announce a change")


class ActivityLogMiddleware:
    def __init__(self, app, service: str):
        self.app = app
        self.service = service

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        method = scope.get("method", "GET")
        path = scope.get("path", "")
        is_write = method in _WRITE
        is_export = method == "GET" and bool(_EXPORT.search(path))
        if not (is_write or is_export) or _SKIP.search(path):
            return await self.app(scope, receive, send)

        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
        client = (scope.get("client") or ("", 0))[0]
        forwarded = headers.get("cf-connecting-ip") or headers.get("x-real-ip")
        # Another Higoverse service calling (not through nginx): its user's
        # own request is already recorded where it arrived.
        if not forwarded and client in ("127.0.0.1", "::1"):
            return await self.app(scope, receive, send)
        who = _who(headers)
        if not who:
            return await self.app(scope, receive, send)

        req_body = bytearray()
        resp_body = bytearray()
        status = {"code": 0, "json": False}

        async def receive_wrapper():
            msg = await receive()
            if msg.get("type") == "http.request" and len(req_body) < _MAX_BODY:
                req_body.extend(msg.get("body", b"")[: _MAX_BODY - len(req_body)])
            return msg

        async def send_wrapper(msg):
            if msg["type"] == "http.response.start":
                status["code"] = msg.get("status", 0)
                ctype = dict((k.decode("latin-1").lower(), v.decode("latin-1")) for k, v in msg.get("headers", [])).get("content-type", "")
                status["json"] = "json" in ctype
            elif msg["type"] == "http.response.body" and status["json"] and len(resp_body) < _MAX_BODY:
                resp_body.extend(msg.get("body", b"")[: _MAX_BODY - len(resp_body)])
            await send(msg)

        try:
            await self.app(scope, receive_wrapper, send_wrapper)
        finally:
            code = status["code"]
            if is_write and code and code < 400 and "/chat/" not in path:
                await anyio.to_thread.run_sync(_announce, who.get("shop_id"), self.service)
            if code and (code < 400 or code == 403):
                try:
                    route = getattr(scope.get("route"), "path", None) or path
                    action = "denied" if code == 403 else ("download" if is_export else "write")
                    label, fields = _labels(_json(bytes(req_body)), _json(bytes(resp_body)) if code < 400 else None)
                    what = re.sub(r"^/api/v\d+/", "", _ID.sub("…", path)).lstrip("/")
                    detail = {"method": method, "what": what[:200], "route": route[:200], "service": self.service, "status": code}
                    if label:
                        detail["label"] = label
                    if fields and is_write:
                        detail["fields"] = fields
                    row = {
                        "id": str(uuid.uuid4()), "at": datetime.now(timezone.utc),
                        "shop_id": who.get("shop_id") or None, "user_id": who["sub"], "role": who.get("role"),
                        "action": action, "detail": json.dumps(detail, default=str),
                        "ip": (forwarded or client or "")[:64] or None,
                        "device": (headers.get("user-agent") or "")[:160] or None,
                    }
                    await anyio.to_thread.run_sync(_write_row, row)
                except Exception:
                    logger.exception("activity log: skipped one entry")
