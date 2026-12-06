import enUS from "./en-US.json";
import ptBR from "./pt-BR.json";

export const defaultLocale = "en-US" as const;
export const localeCookie = "atlas_locale";
export const localeLabels = { "en-US": "English (US)", "pt-BR": "Português (Brasil)" } as const;
export type Locale = keyof typeof localeLabels;
export type Messages = typeof enUS;

export const messages: Record<Locale, Messages> = { "en-US": enUS, "pt-BR": ptBR };
export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && Object.hasOwn(localeLabels, value);
}
