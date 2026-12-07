# Atlas Keycloak login theme

The `atlas` login theme applies Atlas colors and spacing while inheriting the
Keycloak `keycloak.v2` templates and controls. This keeps provider-owned login,
password recovery, password visibility, and authentication steps available.

Compose mounts this directory at `/opt/keycloak/themes`, and
`atlas-realm.json` selects `atlas` as the realm's login theme. Keycloak imports
that realm file only when the realm does not already exist. For an existing
local realm, open the Keycloak Admin Console, select the `atlas` realm, go to
**Realm settings → Themes**, choose **Atlas** for **Login theme**, and save.

The local Compose service runs Keycloak in development mode, where theme files
are read without a server rebuild. Restart Keycloak after changing the mounted
files if the browser continues to show cached assets.
