# Atlas Keycloak login theme

The `atlas` login theme applies Atlas Core colors, spacing, and the project mark
while inheriting the Keycloak `keycloak.v2` templates and controls. This keeps
provider-owned login, password recovery, password visibility, and
authentication steps available. The realm enables the `en`, `pt-BR`, and `es`
login locales, and the application passes the saved interface locale and
resolved color mode through OIDC's `ui_locales` and validated `ui_theme`
parameters. The theme applies `ui_theme` before rendering and falls back to
the shared `atlas_theme` cookie or the system preference.

Compose mounts this directory at `/opt/keycloak/themes`, and
`atlas-realm.json` selects `atlas` as the realm's login theme and registers
`http://localhost:3010/api/auth/callback` as the local OIDC redirect URI. The
web app proxies this callback to the API so temporary OIDC cookies and Atlas
session cookies stay on the browser-facing origin. Set `OIDC_CALLBACK` to the
exact public web origin plus `/api/auth/callback` in other environments, and
register that exact URI with the Keycloak client. Keycloak imports that realm
file only when the realm does not already exist. For an existing local realm,
open the Keycloak Admin Console, select the `atlas` realm, go to
**Realm settings → Themes**, choose **Atlas** for **Login theme**, and save.
Also update the `atlas-web` client redirect URI to
`http://localhost:3010/api/auth/callback`.
For an existing realm, also enable internationalization under **Realm settings
→ Localization**, add English, Brazilian Portuguese, and Spanish as supported
locales, and choose English as the default.

The local Compose service runs Keycloak in development mode, where theme files
are read without a server rebuild. The Atlas login template is based on the
Keycloak 26.3.3 `keycloak.v2` template; it preserves the provider's native form,
error, password recovery, and passkey behavior while omitting automatic input
focus. Restart Keycloak after changing the mounted files if the browser
continues to show cached assets.
