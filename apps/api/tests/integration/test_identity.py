from urllib.parse import parse_qs, urlparse

import httpx
from fastapi.testclient import TestClient

from app.database import SessionLocal
from app.models import DbSession, User
from app.modules.identity import router
from app.modules.identity.session import CSRF_COOKIE, SESSION_COOKIE, token_hash


def test_oidc_session_and_csrf_logout(identity, monkeypatch):
    with SessionLocal() as db:
        subject = db.get(User, identity["user_id"]).oidc_subject

    def exchange(url, *, data, auth, timeout):
        assert url == f"{router.OIDC_INTERNAL_URL}/protocol/openid-connect/token"
        assert data == {
            "grant_type": "authorization_code",
            "code": "fixture-code",
            "redirect_uri": router.OIDC_CALLBACK,
            "client_id": router.OIDC_CLIENT_ID,
        }
        assert auth == (router.OIDC_CLIENT_ID, router.OIDC_CLIENT_SECRET)
        return httpx.Response(200, json={"access_token": "fixture-token"}, request=httpx.Request("POST", url))

    def profile(url, *, headers, timeout):
        assert url == f"{router.OIDC_INTERNAL_URL}/protocol/openid-connect/userinfo"
        assert headers == {"Authorization": "Bearer fixture-token"}
        return httpx.Response(200, json={"sub": subject}, request=httpx.Request("GET", url))

    monkeypatch.setattr(router.httpx, "post", exchange)
    monkeypatch.setattr(router.httpx, "get", profile)

    with TestClient(identity["client"].app, base_url="https://testserver") as browser:
        unsupported_preferences = browser.get(
            "/auth/login",
            params={"ui_locales": "fr", "ui_theme": "system"},
            follow_redirects=False,
        )
        unsupported_query = parse_qs(urlparse(unsupported_preferences.headers["location"]).query)
        assert "ui_locales" not in unsupported_query
        assert "ui_theme" not in unsupported_query

        login = browser.get(
            "/auth/login",
            params={"ui_locales": "pt-BR", "ui_theme": "dark", "return_to": "/portfolios"},
            follow_redirects=False,
        )
        assert login.status_code == 307
        authorization_query = parse_qs(urlparse(login.headers["location"]).query)
        assert authorization_query["ui_locales"] == ["pt-BR"]
        assert authorization_query["ui_theme"] == ["dark"]
        state = authorization_query["state"][0]
        assert state == browser.cookies["atlas_oidc_state"]
        assert "HttpOnly" in login.headers["set-cookie"]
        assert "Path=/api/auth" in login.headers["set-cookie"]

        mismatched = browser.get("/auth/callback", params={"state": "mismatch", "code": "fixture-code"})
        assert (mismatched.status_code, mismatched.json()) == (400, {"detail": "Invalid OIDC callback"})
        callback = browser.get("/auth/callback", params={"state": state, "code": "fixture-code"}, headers={"Cookie": f"atlas_oidc_state={state}"}, follow_redirects=False)
        assert callback.status_code == 303
        assert callback.headers["location"] == f"{router.WEB_ORIGIN}/portfolios"
        csrf = browser.cookies[CSRF_COOKIE]
        token = browser.cookies[SESSION_COOKIE]
        assert "atlas_oidc_state" not in browser.cookies
        callback_cookies = callback.headers.get_list("set-cookie")
        session_cookie = next(cookie for cookie in callback_cookies if cookie.startswith(f"{SESSION_COOKIE}="))
        csrf_cookie = next(cookie for cookie in callback_cookies if cookie.startswith(f"{CSRF_COOKIE}="))
        assert session_cookie.startswith(f"{SESSION_COOKIE}=") and "HttpOnly" in session_cookie
        assert csrf_cookie.startswith(f"{CSRF_COOKIE}=") and "HttpOnly" not in csrf_cookie
        assert session_cookie.endswith("SameSite=lax")
        assert any(cookie.startswith("atlas_oidc_state=") and "Max-Age=0" in cookie and "Path=/api/auth" in cookie for cookie in callback_cookies)
        assert any(cookie.startswith("atlas_oidc_return=") and "Max-Age=0" in cookie and "Path=/api/auth" in cookie for cookie in callback_cookies)

        session = browser.get("/api/v1/auth/session").json()
        assert session["authenticated"] is True
        assert session["csrf_token"] == csrf
        assert session["user"]["id"] == identity["user_id"]
        assert browser.post("/auth/logout").status_code == 403
        logout = browser.post("/auth/logout", headers={"X-CSRF-Token": csrf})
        assert (logout.status_code, logout.json()) == (200, {"logged_out": True})
        assert SESSION_COOKIE not in browser.cookies and CSRF_COOKIE not in browser.cookies
        assert browser.get("/api/v1/auth/session").json()["authenticated"] is False

    with SessionLocal() as db:
        assert db.get(DbSession, token_hash(token)) is None
