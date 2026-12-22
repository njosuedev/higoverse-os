from pydantic import BaseModel, EmailStr, Field
from typing import Optional


# Platform admin registers a staff member into an existing shop.
class AdminCreateUserRequest(BaseModel):
    shop_id:  str
    email:    EmailStr
    password: str
    name:     Optional[str] = None
    role:     str = "cashier"


# Platform admin adds one of Higoverse's own employees (no company).
class AdminCreateStaffRequest(BaseModel):
    name:     str = Field(..., min_length=1, max_length=255)
    email:    EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    can_edit_clients: bool = False
    can_record_tax_payments: bool = False
