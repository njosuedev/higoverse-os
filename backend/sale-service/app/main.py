import os
import traceback
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.routes.sales import router as sale_router
from app.api.routes.debts import router as debt_router
from app.api.routes.proforma import router as proforma_router
from app.api.routes.chat import router as chat_router
from app.api.routes.rentals import router as rental_router
from app.api.routes.ebm import router as ebm_router
from app.api.routes.ledger import router as ledger_router
from app.realtime import router as live_router, hub
from app.db.database import Base, engine

app = FastAPI(
    # The API description (/docs, /openapi.json) lists every route; keep it
    # off the public internet unless ENABLE_API_DOCS=1 is set for debugging.
    openapi_url="/openapi.json" if os.getenv("ENABLE_API_DOCS") == "1" else None,
    title="Sale Service", version="1.0.0")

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
app.add_middleware(ActivityLogMiddleware, service="sale-service")

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(_ALLOWED_ORIGINS),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(sale_router)
app.include_router(debt_router)
app.include_router(proforma_router)
app.include_router(chat_router)
app.include_router(rental_router)
app.include_router(ebm_router)
app.include_router(ledger_router)
app.include_router(live_router)


@app.on_event("startup")
def on_startup():
    # Guarded: a missing/unreachable DATABASE_URL must not crash the ASGI
    # lifespan, which would otherwise take down every route instead of just
    # the DB-dependent endpoints.
    if not engine:
        return
    try:
        # Sales' refund columns first, saved on their own: every sale query reads them.
        with engine.connect() as conn:
            if conn.execute(text("SELECT to_regclass('sales')")).scalar():
                for col, kind in (("refund_of", "VARCHAR"), ("refund_reason", "VARCHAR(20)"), ("refunded_by", "VARCHAR(150)"),
                                  ("released", "JSON"), ("refunded_quantity", "INTEGER NOT NULL DEFAULT 0")):
                    conn.execute(text(f"ALTER TABLE sales ADD COLUMN IF NOT EXISTS {col} {kind}"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_sales_refund_of ON sales (refund_of)"))
                conn.commit()
    except Exception:
        traceback.print_exc()
    try:
        Base.metadata.create_all(bind=engine)
        with engine.connect() as conn:
            conn.execute(text(
                "ALTER TABLE sales ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20)"
            ))
            conn.execute(text(
                "ALTER TABLE sales ADD COLUMN IF NOT EXISTS amount_paid NUMERIC(12, 2)"
            ))
            # Vehicle proforma: customer, payment terms and approval → sale.
            for col, kind in (
                ("salesperson", "VARCHAR"), ("customer_id", "VARCHAR"),
                ("customer_id_no", "VARCHAR"), ("customer_tin", "VARCHAR"),
                ("customer_email", "VARCHAR"), ("customer_country", "VARCHAR"),
                ("customer_company", "VARCHAR"), ("payment_method", "VARCHAR"),
                ("bank_details", "TEXT"), ("deposit_amount", "NUMERIC(12, 2)"),
                ("terms", "TEXT"), ("approved_by", "VARCHAR"),
                ("approved_at", "TIMESTAMP WITH TIME ZONE"),
                ("sold_at", "TIMESTAMP WITH TIME ZONE"), ("sale_ids", "JSON"),
                ("bank_account_ids", "JSON"), ("deposits", "JSON"),
            ):
                conn.execute(text(f"ALTER TABLE proformas ADD COLUMN IF NOT EXISTS {col} {kind}"))
            # RRA EBM: added after the first release of these tables.
            conn.execute(text("ALTER TABLE ebm_configs ADD COLUMN IF NOT EXISTS default_origin VARCHAR(2)"))
            conn.execute(text("ALTER TABLE ebm_invoices ADD COLUMN IF NOT EXISTS refund_note TEXT"))
            conn.execute(text("ALTER TABLE ebm_configs ADD COLUMN IF NOT EXISTS enabled_at TIMESTAMP WITH TIME ZONE"))
            conn.execute(text("ALTER TABLE ebm_invoices ADD COLUMN IF NOT EXISTS refund_recipient VARCHAR(100)"))
            # Rentals: more deposit paid after the agreement (routes/rentals.py).
            conn.execute(text("ALTER TABLE car_rentals ADD COLUMN IF NOT EXISTS extra_deposits JSON"))
            conn.commit()
    except Exception:
        pass


@app.on_event("startup")
async def start_live_hub():
    # Starts LISTENing for live events right away, not on the first phone.
    import asyncio
    hub.start(asyncio.get_running_loop())


@app.get("/")
def root():
    return {"service": "sale-service", "status": "running"}


@app.get("/health")
def health():
    return {"status": "ok"}
