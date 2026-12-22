"""Sends a small live event to the open admin panels of Higoverse's own
people (the "@platform" room of sale-service's hub, app/realtime.py), so a
colleague's screen changes at once instead of after it has loaded again.
Called after the change is saved. Best effort. Everyone in the room gets it:
never put a fee, an amount or a salary in it.
"""
import json
import logging
from datetime import datetime, timezone

from sqlalchemy import text

from app.core.activity_log import _CHANNEL, PLATFORM_ROOM
from app.db.shop_session import shop_engine

logger = logging.getLogger("auth-service")


def push(actor, kind: str, data: dict) -> None:
    if shop_engine is None:
        return
    try:
        with shop_engine.begin() as conn:   # sale-service listens on shopdb
            conn.execute(text("SELECT pg_notify(:c, :p)"), {"c": _CHANNEL, "p": json.dumps({
                "type": kind, "shop_id": PLATFORM_ROOM, "at": datetime.now(timezone.utc).isoformat(),
                "by": {"id": str(actor.id), "name": actor.name or actor.email}, "data": data,
            }, default=str)})
    except Exception:
        logger.exception("live updates: could not send %s", kind)
