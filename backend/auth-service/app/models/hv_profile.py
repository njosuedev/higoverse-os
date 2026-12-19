from datetime import datetime, timezone

from sqlalchemy import Column, DateTime, ForeignKey, String, Text
from sqlalchemy.dialects.postgresql import UUID

from app.db.base import Base


def _now():
    return datetime.now(timezone.utc)


class HvProfile(Base):
    """What one of Higoverse's own people (admin or staff) tells about
    themselves. Their name stays in users. A table of its own (nothing
    existing changes)."""
    __tablename__ = "hv_profiles"

    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    phone = Column(String(20), nullable=True)       # international form, +250…
    job_title = Column(String(100), nullable=True)
    photo = Column(Text, nullable=True)             # small square JPEG, data URL
    updated_at = Column(DateTime(timezone=True), nullable=False, default=_now, onupdate=_now)
