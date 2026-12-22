ADMIN_PERMISSIONS = [
    "products", "categories", "inventory", "purchases", "sales",
    "customers", "suppliers", "expenses", "reports", "settings", "staff",
]

# Higoverse's own people: they belong to no company.
#   admin     runs the platform.
#   hv_staff  an employee of Higoverse: the tax clients (without the fees) and
#             a read-only list of the system's users, nothing else.
HV_STAFF = "hv_staff"
PLATFORM_ROLES = {"admin", HV_STAFF}
# Given by the admin to one employee at a time: changing a tax client's details.
EDIT_CLIENTS = "clients.edit"
# Also one employee at a time: recording what tax clients paid (Income page).
# Every employee may record Higoverse's other, daily income.
TAX_PAYMENTS = "income.tax"

# Default permission slugs granted to each staff role at creation time.
ROLE_PERMISSIONS: dict[str, list[str]] = {
    "admin":       ADMIN_PERMISSIONS,
    "owner":       ADMIN_PERMISSIONS,
    "manager":     ["products", "categories", "inventory", "purchases", "sales",
                     "customers", "suppliers", "expenses", "reports"],
    "cashier":     ["sales", "customers"],
    "storekeeper": ["products", "categories", "inventory", "purchases", "suppliers"],
    "accountant":  ["expenses", "reports", "sales", "purchases"],
}


def default_permissions(role: str) -> list[str]:
    return ROLE_PERMISSIONS.get(role, [])
