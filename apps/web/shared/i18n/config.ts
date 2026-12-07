import enUS from "./en-US.json";
import ptBR from "./pt-BR.json";
import es from "./es.json";

export const supportedLocales = ["en-US", "pt-BR", "es"] as const;
export type Locale = typeof supportedLocales[number];
export type Messages = typeof enUS;
export const messagesByLocale: Record<Locale, Messages> = {
  "en-US": enUS,
  "pt-BR": ptBR,
  es,
};

export function isLocale(value: string | undefined): value is Locale {
  return Boolean(value && supportedLocales.includes(value as Locale));
}

function localeFromLanguageTag(value: string): Locale | undefined {
  const language = value.trim().toLowerCase().split("-")[0];
  if (language === "pt") return "pt-BR";
  if (language === "es") return "es";
  if (language === "en") return "en-US";
  return undefined;
}

export function localeFromAcceptLanguage(value: string | null): Locale {
  const preferred = (value ?? "")
    .split(",")
    .map((entry) => {
      const [tag, quality] = entry.trim().split(";q=");
      return { tag, quality: quality === undefined ? 1 : Number(quality) };
    })
    .filter((entry) => Number.isFinite(entry.quality) && entry.quality > 0)
    .sort((left, right) => right.quality - left.quality);

  for (const entry of preferred) {
    const locale = localeFromLanguageTag(entry.tag);
    if (locale) return locale;
  }
  return "en-US";
}
