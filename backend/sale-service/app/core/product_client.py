import hashlib
import hmac
import logging

import requests
from app.core.config import settings

logger = logging.getLogger(__name__)


def _internal_headers(token: str) -> dict:
    """Bearer token plus the signed service header, so product-service returns
    real cost prices (needed for profit) even when the user is car-company
    staff who may not see them in the app."""
    sig = hmac.new(settings.SECRET_KEY.encode(), b"higoverse-internal-v1", hashlib.sha256).hexdigest()
    return {"Authorization": f"Bearer {token}", "X-Higoverse-Internal": sig}


def get_product(product_id: str, token: str) -> dict | None:
    try:
        res = requests.get(
            f"{settings.PRODUCT_SERVICE_URL}/products/{product_id}",
            headers=_internal_headers(token),
            timeout=10,
        )
        if res.ok:
            return res.json().get("data")
        logger.warning("product-service GET /products/%s returned %s", product_id, res.status_code)
    except Exception as e:
        logger.error("Failed to fetch product %s: %s", product_id, e)
    return None


def update_product_stock(product_id: str, new_quantity: int, product: dict, token: str) -> bool:
    try:
        # Only the quantity changes on a sale. Sending name/prices back would
        # risk overwriting them (e.g. with a value another request changed).
        payload = {"quantity": max(0, new_quantity)}

        res = requests.put(
            f"{settings.PRODUCT_SERVICE_URL}/products/{product_id}",
            json=payload,
            headers={**_internal_headers(token), "Content-Type": "application/json"},
            timeout=10,
        )
        if not res.ok:
            logger.warning("product-service PUT /products/%s returned %s: %s", product_id, res.status_code, res.text)
        return res.ok
    except Exception as e:
        logger.error("Failed to update stock for product %s: %s", product_id, e)
        return False


def restock(product_id: str, quantity: int, attributes: str | None, token: str) -> bool:
    """Refunded goods go back into stock; `attributes`, when given, replaces
    the car's details (its buyer's reservation taken off) in the same change."""
    body: dict = {"quantity": max(0, quantity)}
    if attributes is not None:
        body["attributes"] = attributes
    try:
        res = requests.put(
            f"{settings.PRODUCT_SERVICE_URL}/products/{product_id}",
            json=body,
            headers={**_internal_headers(token), "Content-Type": "application/json"},
            timeout=10,
        )
        if not res.ok:
            logger.warning("product-service PUT /products/%s returned %s: %s", product_id, res.status_code, res.text)
        return res.ok
    except Exception as e:
        logger.error("Failed to restock product %s: %s", product_id, e)
        return False


def update_product_attributes(product_id: str, attributes: str | None, token: str) -> bool:
    """Saves a car's details (its `attributes` JSON text), e.g. to book it
    for a proforma's customer. Only the attributes are sent."""
    try:
        res = requests.put(
            f"{settings.PRODUCT_SERVICE_URL}/products/{product_id}",
            json={"attributes": attributes},
            headers={**_internal_headers(token), "Content-Type": "application/json"},
            timeout=10,
        )
        if not res.ok:
            logger.warning("product-service PUT /products/%s returned %s: %s", product_id, res.status_code, res.text)
        return res.ok
    except Exception as e:
        logger.error("Failed to update attributes of product %s: %s", product_id, e)
        return False


def get_car_deposits(token: str) -> list[dict] | None:
    """Every car of the caller's business holding deposits (for the general
    ledger), or None when product-service can't be reached."""
    try:
        res = requests.get(
            f"{settings.PRODUCT_SERVICE_URL}/products/ledger-deposits",
            headers=_internal_headers(token),
            timeout=15,
        )
        if res.ok:
            return res.json().get("data") or []
        logger.warning("product-service GET /products/ledger-deposits returned %s", res.status_code)
    except Exception as e:
        logger.error("Failed to fetch car deposits: %s", e)
    return None
