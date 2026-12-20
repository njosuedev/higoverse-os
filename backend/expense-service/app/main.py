import logging
import os
import traceback
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes.expenses import router as expense_router
from app.api.routes.payroll import router as payroll_router
from app.api.routes.incomes import router as income_router
from app.api.routes.ledger import router as ledger_router
from app.api.routes.declarations import router as declaration_router
from app.core import voucher as _voucher  # noqa: F401  (numbers new expenses)
from app.models import payroll as _payroll_models  # noqa: F401  (tables for create_all)
from app.models import correction as _correction_models  # noqa: F401
from app.models import income as _income_models  # noqa: F401
from app.db.database import Base, engine

app = FastAPI(
    # The API description (/docs, /openapi.json) lists every route; keep it
    # off the public internet unless ENABLE_API_DOCS=1 is set for debugging.
    openapi_url="/openapi.json" if os.getenv("ENABLE_API_DOCS") == "1" else None,
    title="Expense Service", version="1.0.0", redirect_slashes=False)

_ALLOWED_ORIGINS = {
    "http://localhost:3000",
    "https://higoverse.vercel.app",
}


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    origin = request.headers.get("origin", "")
    extra = {"Access-Control-Allow-Origin": origin} if origin in _ALLOWED_ORIGINS else {}
    # Full traceback goes to the function logs; the client gets a generic
    # message because the raw text can contain DB hosts, SQL or credentials.
    traceback.print_exception(exc)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"}, headers=extra)


# The system log: every change made with a signed-in account (app/core/activity_log.py).
from app.core.activity_log import ActivityLogMiddleware  # noqa: E402
app.add_middleware(ActivityLogMiddleware, service="expense-service")

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(_ALLOWED_ORIGINS),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(expense_router)
app.include_router(payroll_router)
app.include_router(income_router)
app.include_router(ledger_router)
app.include_router(declaration_router)


@app.on_event("startup")
def on_startup():
    # Guarded: a missing/unreachable DATABASE_URL must not crash the ASGI
    # lifespan, which would otherwise take down every route instead of just
    # the DB-dependent endpoints.
    if not engine:
        return
    try:
        Base.metadata.create_all(bind=engine)
        with engine.connect() as conn:
            from sqlalchemy import text
            for col_sql in [
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS proof_data TEXT",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS payment_method TEXT",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS bank_name TEXT",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS bank_account TEXT",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS receiver_phone TEXT",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS direction VARCHAR(3)",
                "ALTER TABLE incomes ADD COLUMN IF NOT EXISTS proof_data TEXT",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS scope VARCHAR(10)",
                "ALTER TABLE incomes ADD COLUMN IF NOT EXISTS scope VARCHAR(10)",
                # RRA Tax Ledger: expenses not supported by EBM
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS ebm_support VARCHAR(4)",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS supplier_name VARCHAR(150)",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS supplier_tin VARCHAR(40)",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS doc_ref VARCHAR(100)",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS no_ebm_reason VARCHAR(20)",
                # Internal reference of each expense (core/voucher.py)
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS voucher_no VARCHAR(20)",
                # Expenses and income paid in USD or CNY (core/money.py)
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS currency VARCHAR(3)",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS foreign_amount NUMERIC(14,2)",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS exchange_rate NUMERIC(14,4)",
                "ALTER TABLE incomes ADD COLUMN IF NOT EXISTS currency VARCHAR(3)",
                "ALTER TABLE incomes ADD COLUMN IF NOT EXISTS foreign_amount NUMERIC(14,2)",
                "ALTER TABLE incomes ADD COLUMN IF NOT EXISTS exchange_rate NUMERIC(14,4)",
                # Pay slip details
                "ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS bank_name VARCHAR(100)",
                "ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS bank_account VARCHAR(60)",
                "ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS contract_end DATE",
                "ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS working_days INTEGER DEFAULT 26",
                "ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS bonus NUMERIC(12,2) NOT NULL DEFAULT 0",
                "ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS accommodation NUMERIC(12,2) NOT NULL DEFAULT 0",
                "ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS overtime_hours NUMERIC(6,2) NOT NULL DEFAULT 0",
                "ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS overtime_amount NUMERIC(12,2) NOT NULL DEFAULT 0",
                "ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS bank_name VARCHAR(100)",
                "ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS bank_account VARCHAR(60)",
                "ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS contract_start DATE",
                "ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS contract_end DATE",
                "ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS working_days INTEGER",
                "ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS late_days INTEGER NOT NULL DEFAULT 0",
                "ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS leave_days INTEGER NOT NULL DEFAULT 0",
                "ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS sick_days INTEGER NOT NULL DEFAULT 0",
            ]:
                conn.execute(text(col_sql))
            conn.commit()
    except Exception:
        pass
    # Number the expenses recorded before references existed, then make
    # references unique per business (on its own: never blocks the above).
    try:
        from sqlalchemy import text
        from app.core.voucher import BACKFILL_SQL
        with engine.begin() as conn:
            conn.execute(text(BACKFILL_SQL))
            conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ux_expenses_shop_voucher ON expenses (shop_id, voucher_no)"))
    except Exception:
        logging.getLogger("expense-service").exception("expense references: numbering failed")
    # The history of type corrections is append-only (models/correction.py):
    # the database itself refuses to change, delete or empty it.
    try:
        with engine.connect() as conn:
            from sqlalchemy import text
            for sql in [
                "CREATE OR REPLACE FUNCTION hgv_corrections_locked() RETURNS trigger AS $$ "
                "BEGIN RAISE EXCEPTION 'transaction_corrections is append-only: corrections are never changed or deleted'; END; "
                "$$ LANGUAGE plpgsql",
                "DROP TRIGGER IF EXISTS transaction_corrections_no_change ON transaction_corrections",
                "CREATE TRIGGER transaction_corrections_no_change BEFORE UPDATE OR DELETE ON transaction_corrections "
                "FOR EACH ROW EXECUTE PROCEDURE hgv_corrections_locked()",
                "DROP TRIGGER IF EXISTS transaction_corrections_no_truncate ON transaction_corrections",
                "CREATE TRIGGER transaction_corrections_no_truncate BEFORE TRUNCATE ON transaction_corrections "
                "FOR EACH STATEMENT EXECUTE PROCEDURE hgv_corrections_locked()",
            ]:
                conn.execute(text(sql))
            conn.commit()
    except Exception:
        pass


@app.get("/")
def root():
    return {"service": "expense-service", "status": "running"}


@app.get("/health")
def health():
    return {"status": "ok"}
