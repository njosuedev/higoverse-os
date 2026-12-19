"""The profile of one of Higoverse's own people, set by themselves: name,
job title, phone and photo. Always the signed-in person's own; the email is
changed by the admin only (it is what they sign in with).

GET /api/v1/admin/profile
PUT /api/v1/admin/profile   only the fields sent are changed
"""
import re
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.api.v1.admin import _audit, require_platform
from app.core.company import clean_phone
from app.db.deps import get_db
from app.models.hv_profile import HvProfile
from app.models.user import User

router = APIRouter()

_PHOTO = re.compile(r"data:image/jpeg;base64,[A-Za-z0-9+/]+=*")


class ProfileIn(BaseModel):
    name: Optional[str] = Field(None, max_length=255)
    job_title: Optional[str] = Field(None, max_length=100)
    phone: Optional[str] = Field(None, max_length=40)
    photo: Optional[str] = Field(None, max_length=200_000)

    @field_validator("name", "job_title")
    @classmethod
    def _text(cls, v):
        return (" ".join(v.split()) or None) if v is not None else None

    @field_validator("phone")
    @classmethod
    def _phone(cls, v):
        return clean_phone(v) if v and v.strip() else None

    @field_validator("photo")
    @classmethod
    def _photo(cls, v):
        if not v:
            return None
        if not _PHOTO.fullmatch(v):
            raise ValueError("Send a JPEG photo")
        return v


def _fmt(user: User, p: HvProfile | None) -> dict:
    return {
        "name": user.name, "email": user.email, "role": user.role,
        "job_title": p.job_title if p else None, "phone": p.phone if p else None, "photo": p.photo if p else None,
    }


@router.get("/profile")
def my_profile(db: Session = Depends(get_db), me: User = Depends(require_platform)):
    return {"success": True, "data": _fmt(me, db.get(HvProfile, me.id))}


@router.put("/profile")
def set_my_profile(body: ProfileIn, db: Session = Depends(get_db), me: User = Depends(require_platform)):
    changes = body.model_dump(exclude_unset=True)
    if "name" in changes:
        name = changes.pop("name")
        if not name:
            raise HTTPException(status_code=422, detail="Name is required")
        if name != me.name:
            _audit(db, me, "user.edit", "user", me.id, me.email, name={"from": me.name, "to": name})
            me.name = name
    p = db.get(HvProfile, me.id)
    if changes and not p:
        p = HvProfile(user_id=me.id)
        db.add(p)
    for k, v in changes.items():
        setattr(p, k, v)
    db.commit()
    return {"success": True, "data": _fmt(me, p)}
