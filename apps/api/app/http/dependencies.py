import hmac

from fastapi import HTTPException, Request, status

from app.database import SessionLocal
from app.modules.identity import ActorContext
from app.modules.identity.session import CSRF_COOKIE, SESSION_COOKIE, lookup_actor


def db_session():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def get_current_context(request: Request) -> ActorContext:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    actor = lookup_actor(token)
    if actor is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired")
    return actor


def require_csrf(request: Request) -> None:
    cookie = request.cookies.get(CSRF_COOKIE)
    header = request.headers.get("x-csrf-token")
    if not cookie or not header or not hmac.compare_digest(cookie, header):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="CSRF validation failed")
