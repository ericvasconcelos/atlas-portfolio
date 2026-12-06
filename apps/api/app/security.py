import hashlib
import hmac
import os
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, Request, status
from sqlalchemy import select

from app.database import SessionLocal
from app.models import DbSession, Membership, User


SESSION_COOKIE = "atlas_session"
CSRF_COOKIE = "atlas_csrf"


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class ActorContext:
    user_id: str
    organization_id: str
    email: str
    display_name: str
    role: str


def get_current_context(request: Request) -> ActorContext:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")

    with SessionLocal() as db:
        row = db.execute(
            select(DbSession, User, Membership)
            .join(User, User.id == DbSession.user_id)
            .join(Membership, Membership.user_id == User.id)
            .where(
                DbSession.token_hash == token_hash(token),
                DbSession.expires_at > datetime.now(timezone.utc),
                User.active.is_(True),
                Membership.active.is_(True),
            )
            .limit(1)
        ).first()
        if row is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired")
        _, user, membership = row
        return ActorContext(
            user_id=user.id,
            organization_id=membership.organization_id,
            email=user.email,
            display_name=user.display_name,
            role=membership.role,
        )


def require_csrf(request: Request) -> None:
    cookie = request.cookies.get(CSRF_COOKIE)
    header = request.headers.get("x-csrf-token")
    if not cookie or not header or not hmac.compare_digest(cookie, header):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="CSRF validation failed")


def new_session(db, user: User) -> tuple[str, str]:
    token = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(24)
    db.add(
        DbSession(
            token_hash=token_hash(token),
            user_id=user.id,
            expires_at=datetime.now(timezone.utc) + timedelta(hours=int(os.getenv("SESSION_HOURS", "8"))),
        )
    )
    return token, csrf
