import { cookies, headers } from "next/headers";
import { isLocale, localeFromAcceptLanguage, type Locale } from "./config";

export type ThemePreference = "system" | "light" | "dark";

export type RequestPreferences = {
  locale: Locale;
  theme: ThemePreference;
  hideValues: boolean;
};

export async function getRequestPreferences(): Promise<RequestPreferences> {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const savedLocale = cookieStore.get("atlas_locale")?.value;
  const savedTheme = cookieStore.get("atlas_theme")?.value;
  const locale = isLocale(savedLocale)
    ? savedLocale
    : localeFromAcceptLanguage(requestHeaders.get("accept-language"));

  return {
    locale,
    theme: savedTheme === "light" || savedTheme === "dark" ? savedTheme : "system",
    hideValues: cookieStore.get("atlas_hide_values")?.value === "1",
  };
}
