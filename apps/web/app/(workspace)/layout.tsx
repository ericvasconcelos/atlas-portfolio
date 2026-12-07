import { getRequestPreferences } from "../../shared/i18n/request-preferences";
import { PreferencesProvider } from "../../workspace/preferences-provider";
import AtlasAppShell from "../../workspace/atlas-shell";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const preferences = await getRequestPreferences();

  return (
    <PreferencesProvider
      initialLocale={preferences.locale}
      initialTheme={preferences.theme}
      initialHideValues={preferences.hideValues}
    >
      <AtlasAppShell>{children}</AtlasAppShell>
    </PreferencesProvider>
  );
}
