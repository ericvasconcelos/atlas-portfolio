import os
import secrets
from urllib.parse import unquote, urlencode, urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import select

from app.database import SessionLocal
from app.http.dependencies import get_current_context, require_csrf
from app.models import AuditEvent, DbSession, Membership, User
from app.modules.identity import ActorContext
from app.modules.identity.session import CSRF_COOKIE, SESSION_COOKIE, new_session, token_hash


router = APIRouter()
SESSION_MAX_AGE = int(os.getenv("SESSION_HOURS", "8")) * 60 * 60
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"
OIDC_ISSUER = os.getenv("OIDC_ISSUER", "http://localhost:8080/realms/atlas").rstrip("/")
OIDC_INTERNAL_URL = os.getenv("OIDC_INTERNAL_URL", "http://keycloak:8080/realms/atlas").rstrip("/")
OIDC_CLIENT_ID = os.getenv("OIDC_CLIENT_ID", "atlas-web")
OIDC_CLIENT_SECRET = os.getenv("OIDC_CLIENT_SECRET", "atlas-local-secret")
OIDC_CALLBACK = os.getenv("OIDC_CALLBACK", "http://localhost:3010/api/auth/callback")
WEB_ORIGIN = os.getenv("WEB_ORIGIN", "http://localhost:3010")
SUPPORTED_UI_LOCALES = {"en-US", "pt-BR", "es"}
SUPPORTED_UI_THEMES = {"light", "dark"}


def workspace_return_path(value: str | None) -> str | None:
    if not value:
        return None
    decoded = unquote(value)
    parsed = urlsplit(decoded)
    if "\\" in decoded or any(ord(character) < 32 for character in decoded):
        return None
    if parsed.scheme or parsed.netloc or parsed.path.startswith("//"):
        return None
    if any(segment in {".", ".."} for segment in parsed.path.split("/")):
        return None
    if parsed.path != "/portfolios" and not parsed.path.startswith("/portfolios/"):
        return None
    return value


def set_session_cookies(response: Response, token: str, csrf: str) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=SESSION_MAX_AGE,
        path="/",
    )
    response.set_cookie(
        CSRF_COOKIE,
        csrf,
        httponly=False,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=SESSION_MAX_AGE,
        path="/",
    )


@router.get("/auth/login", include_in_schema=False)
def oidc_login(request: Request, response: Response):
    state = secrets.token_urlsafe(32)
    parameters = {
        "client_id": OIDC_CLIENT_ID,
        "redirect_uri": OIDC_CALLBACK,
        "response_type": "code",
        "scope": "openid profile email",
        "state": state,
    }
    locale = request.query_params.get("ui_locales")
    if locale in SUPPORTED_UI_LOCALES:
        parameters["ui_locales"] = locale
    theme = request.query_params.get("ui_theme")
    if theme in SUPPORTED_UI_THEMES:
        parameters["ui_theme"] = theme
    query = urlencode(parameters)
    redirect = RedirectResponse(f"{OIDC_ISSUER}/protocol/openid-connect/auth?{query}")
    redirect.set_cookie("atlas_oidc_state", state, httponly=True, secure=COOKIE_SECURE, samesite="lax", max_age=300, path="/api/auth")
    return_path = workspace_return_path(request.query_params.get("return_to"))
    if return_path:
        redirect.set_cookie("atlas_oidc_return", return_path, httponly=True, secure=COOKIE_SECURE, samesite="lax", max_age=300, path="/api/auth")
    else:
        redirect.delete_cookie("atlas_oidc_return", path="/api/auth")
    return redirect


@router.get("/auth/callback", include_in_schema=False)
def oidc_callback(request: Request, code: str | None = None, state: str | None = None):
    expected_state = request.cookies.get("atlas_oidc_state")
    if not code or not state or not expected_state or not secrets.compare_digest(state, expected_state):
        raise HTTPException(status_code=400, detail="Invalid OIDC callback")
    try:
        token_response = httpx.post(
            f"{OIDC_INTERNAL_URL}/protocol/openid-connect/token",
            data={"grant_type": "authorization_code", "code": code, "redirect_uri": OIDC_CALLBACK, "client_id": OIDC_CLIENT_ID},
            auth=(OIDC_CLIENT_ID, OIDC_CLIENT_SECRET),
            timeout=8,
        )
        token_response.raise_for_status()
        access_token = token_response.json()["access_token"]
        profile_response = httpx.get(
            f"{OIDC_INTERNAL_URL}/protocol/openid-connect/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=8,
        )
        profile_response.raise_for_status()
        profile = profile_response.json()
    except (httpx.HTTPError, KeyError, ValueError):
        raise HTTPException(status_code=401, detail="Identity provider sign-in failed")

    with SessionLocal.begin() as db:
        user = db.scalar(select(User).where(User.oidc_subject == profile.get("sub"), User.active.is_(True)))
        if user is None:
            raise HTTPException(status_code=403, detail="This identity is not a member of an Atlas organization")
        membership = db.scalar(select(Membership).where(Membership.user_id == user.id, Membership.active.is_(True)))
        if membership is None:
            raise HTTPException(status_code=403, detail="This identity has no active organization membership")
        session_token, csrf = new_session(db, user)
        db.add(AuditEvent(
            organization_id=membership.organization_id,
            actor_id=user.id,
            action="identity.login",
            resource_id=user.id,
            details={"provider": "local-oidc"},
        ))
    return_path = workspace_return_path(request.cookies.get("atlas_oidc_return")) or "/portfolios"
    response = RedirectResponse(f"{WEB_ORIGIN.rstrip('/')}{return_path}", status_code=303)
    set_session_cookies(response, session_token, csrf)
    response.delete_cookie("atlas_oidc_state", path="/api/auth")
    response.delete_cookie("atlas_oidc_return", path="/api/auth")
    return response


@router.post("/auth/logout", include_in_schema=False, dependencies=[Depends(require_csrf)])
def logout(request: Request, response: Response, actor: ActorContext = Depends(get_current_context)):
    token = request.cookies.get(SESSION_COOKIE)
    with SessionLocal.begin() as db:
        session = db.get(DbSession, token_hash(token or ""))
        if session:
            db.delete(session)
        db.add(AuditEvent(organization_id=actor.organization_id, actor_id=actor.user_id, action="identity.logout", resource_id=actor.user_id, details={}))
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.delete_cookie(CSRF_COOKIE, path="/")
    return {"logged_out": True}


@router.get("/api/v1/auth/session", tags=["identity"])
def session_info(request: Request, response: Response):
    csrf = request.cookies.get(CSRF_COOKIE)
    if not csrf:
        csrf = secrets.token_urlsafe(24)
        response.set_cookie(CSRF_COOKIE, csrf, httponly=False, secure=COOKIE_SECURE, samesite="lax", max_age=SESSION_MAX_AGE, path="/")
    try:
        actor = get_current_context(request)
    except HTTPException as error:
        if error.status_code != 401:
            raise
        return {"authenticated": False, "csrf_token": csrf}
    return {
        "authenticated": True,
        "csrf_token": csrf,
        "user": {"id": actor.user_id, "email": actor.email, "display_name": actor.display_name, "role": actor.role},
    }
