import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { messagesByLocale } from "../../shared/i18n/config";
import { getRequestPreferences, hasAuthenticatedSession } from "../../shared/i18n/request-preferences";
import { safeWorkspacePath } from "../../shared/routes/auth";
import { PreferencesProvider } from "../../workspace/preferences-provider";
import AtlasAppShell from "../../workspace/atlas-shell";

export async function generateMetadata(): Promise<Metadata> {
  const preferences = await getRequestPreferences();
  return {
    title: messagesByLocale[preferences.locale].app.workspace,
    robots: { index: false, follow: false },
  };
}

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const [preferences, authenticated, requestHeaders] = await Promise.all([getRequestPreferences(), hasAuthenticatedSession(), headers()]);
  if (!authenticated) {
    const returnTo = safeWorkspacePath(requestHeaders.get("x-atlas-workspace-path") ?? undefined) ?? "/portfolios";
    redirect(`/?return_to=${encodeURIComponent(returnTo)}`);
  }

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
