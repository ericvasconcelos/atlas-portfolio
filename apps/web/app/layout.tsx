import "./style.css";
import type { Metadata } from "next";
import { messagesByLocale } from "../shared/i18n/config";
import { getRequestPreferences } from "../shared/i18n/request-preferences";

export async function generateMetadata(): Promise<Metadata> {
  const preferences = await getRequestPreferences();
  return {
    title: "Atlas Portfolio",
    description: messagesByLocale[preferences.locale].metadataDescription,
  };
}

export default async function Layout({ children }: { children: React.ReactNode }) {
  const preferences = await getRequestPreferences();
  const dataTheme = preferences.theme === "system" ? undefined : preferences.theme;
  return <html lang={preferences.locale} data-theme={dataTheme}><body>{children}</body></html>;
}

