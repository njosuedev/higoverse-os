import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, Column, DateTime, Index, String
from sqlalchemy.dialects.postgresql import UUID

from app.db.base import Base


class StaffActivity(Base):
    """What a person did on their account (the system log): signed in or
    failed to, opened a page, downloaded or printed a document, changed
    something, changed their password. The platform admin sees everyone's;
    a business's owner and admins see their accountant's.
    A table of its own (nothing existing changes); rows are only ever added."""
    __tablename__ = "staff_activity"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
    shop_id = Column(UUID(as_uuid=True), nullable=True)    # none for the platform admin
    user_id = Column(UUID(as_uuid=True), nullable=False)
    role = Column(String(20), nullable=True)
    action = Column(String(20), nullable=False)    # login | login_failed | logout | password | denied | page | download | print | write
    detail = Column(JSON, nullable=True)           # path, file name, method…
    ip = Column(String(64), nullable=True)
    device = Column(String(160), nullable=True)    # the browser's user agent, shortened

    __table_args__ = (
        Index("ix_staff_activity_user_at", "shop_id", "user_id", "at"),
        Index("ix_staff_activity_at", "at"),
    )
