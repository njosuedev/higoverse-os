import uuid
from datetime import datetime, timezone

from sqlalchemy import Column, DateTime, ForeignKey, Integer, LargeBinary, String
from sqlalchemy.dialects.postgresql import UUID

from app.db.base import Base


class HvExpenseFile(Base):
    """A Word document (.docx) kept as proof of one of Higoverse's expenses
    (a quotation, a signed request…). Stored in the database so the nightly
    backup covers it; removed with its expense. A table of its own (nothing
    existing changes)."""
    __tablename__ = "hv_expense_files"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    expense_id = Column(UUID(as_uuid=True), ForeignKey("hv_expenses.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    size = Column(Integer, nullable=False)                          # bytes
    data = Column(LargeBinary, nullable=False)
    created_by = Column(String(255), nullable=True)                 # email of who attached it
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
