import { cookies, headers } from "next/headers";
import { isLocale, localeFromAcceptLanguage, type Locale } from "./config";

export type ThemePreference = "system" | "light" | "dark";

export type RequestPreferences = {
  locale: Locale;
  theme: ThemePreference;
  hideValues: boolean;
};

export async function hasAuthenticatedSession(): Promise<boolean> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get("atlas_session")?.value;
  if (!sessionCookie) return false;

  try {
    const apiOrigin = process.env.API_URL ?? "http://localhost:8000";
    const response = await fetch(new URL("/api/v1/auth/session", apiOrigin), {
      headers: { cookie: `atlas_session=${encodeURIComponent(sessionCookie)}` },
      cache: "no-store",
    });
    if (!response.ok) return false;
    const session: unknown = await response.json();
    return typeof session === "object" && session !== null && "authenticated" in session && session.authenticated === true;
  } catch {
    return false;
  }
}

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
