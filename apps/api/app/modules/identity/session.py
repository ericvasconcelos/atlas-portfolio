import hashlib
import os
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.database import SessionLocal
from app.models import DbSession, Membership, User
from app.modules.identity import ActorContext


SESSION_COOKIE = "atlas_session"
CSRF_COOKIE = "atlas_csrf"


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def lookup_actor(token: str) -> ActorContext | None:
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
            return None
        _, user, membership = row
        return ActorContext(
            user_id=user.id,
            organization_id=membership.organization_id,
            email=user.email,
            display_name=user.display_name,
            role=membership.role,
        )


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
