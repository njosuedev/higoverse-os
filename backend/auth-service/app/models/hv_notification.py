import uuid
from datetime import datetime, timezone

from sqlalchemy import Column, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.dialects.postgresql import UUID

from app.db.base import Base


class HvNotification(Base):
    """One line in the bell of one of Higoverse's own people (admin or
    staff): something a colleague did, or a notice a colleague wrote. Kept
    here, so it waits for people who were away. A table of its own (nothing
    existing changes)."""
    __tablename__ = "hv_notifications"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)   # who it is for
    kind = Column(String(30), nullable=False)          # core/notify.py KINDS
    actor_id = Column(UUID(as_uuid=True), nullable=True)
    actor_name = Column(String(255), nullable=True)
    text = Column(Text, nullable=True)                 # what it is about (a client, an expense), or the notice
    count = Column(Integer, nullable=False, default=1)   # several of the same kind in a row are one line
    at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
    read_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (Index("ix_hv_notifications_user_at", "user_id", "at"),)
