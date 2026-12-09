import "./globals.css";
import type { Metadata } from "next";
import { getRequestPreferences } from "../shared/i18n/request-preferences";

export async function generateMetadata(): Promise<Metadata> {
  const publicOrigin = process.env.WEB_ORIGIN;
  return {
    ...(publicOrigin ? { metadataBase: new URL(publicOrigin) } : {}),
    title: { default: "Atlas Portfolio", template: "%s | Atlas Portfolio" },
    icons: { icon: "/icon.svg", shortcut: "/icon.svg" },
  };
}

export default async function Layout({ children }: { children: React.ReactNode }) {
  const preferences = await getRequestPreferences();
  const dataTheme = preferences.theme === "system" ? undefined : preferences.theme;
  return <html lang={preferences.locale} data-theme={dataTheme}><body>{children}</body></html>;
}
