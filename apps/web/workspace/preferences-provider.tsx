"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { messagesByLocale, type Locale, type Messages } from "../shared/i18n/config";
import type { ThemePreference } from "../shared/i18n/request-preferences";

type PreferencesContextValue = {
  locale: Locale;
  messages: Messages;
  theme: Exclude<ThemePreference, "system">;
  hideValues: boolean;
  setLocale: (locale: Locale) => void;
  setTheme: (theme: ThemePreference) => void;
  toggleHideValues: () => void;
};

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

function savePreference(name: string, value: string) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

function applyTheme(theme: ThemePreference) {
  const root = document.documentElement;
  if (theme === "system") {
    delete root.dataset.theme;
    root.style.colorScheme = "light dark";
  } else {
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
  }
}

export function PreferencesProvider({
  initialLocale,
  initialTheme,
  initialHideValues,
  children,
}: {
  initialLocale: Locale;
  initialTheme: ThemePreference;
  initialHideValues: boolean;
  children: React.ReactNode;
}) {
  const [locale, updateLocale] = useState(initialLocale);
  const [theme, updateTheme] = useState<Exclude<ThemePreference, "system">>(initialTheme === "dark" ? "dark" : "light");
  const themeWasSelected = useRef(initialTheme !== "system");
  const [hideValues, updateHideValues] = useState(initialHideValues);

  useEffect(() => {
    if (initialTheme !== "system") return;

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const syncSystemTheme = () => {
      if (themeWasSelected.current) return;
      updateTheme(media.matches ? "dark" : "light");
      applyTheme("system");
    };
    syncSystemTheme();
    media.addEventListener("change", syncSystemTheme);
    return () => media.removeEventListener("change", syncSystemTheme);
  }, [initialTheme]);

  const setLocale = useCallback((nextLocale: Locale) => {
    updateLocale(nextLocale);
    document.documentElement.lang = nextLocale;
    savePreference("atlas_locale", nextLocale);
  }, []);

  const setTheme = useCallback((nextTheme: ThemePreference) => {
    if (nextTheme === "system") return;
    themeWasSelected.current = true;
    updateTheme(nextTheme);
    applyTheme(nextTheme);
    savePreference("atlas_theme", nextTheme);
  }, []);

  const toggleHideValues = useCallback(() => {
    updateHideValues((current) => {
      const next = !current;
      savePreference("atlas_hide_values", next ? "1" : "0");
      return next;
    });
  }, []);

  const value = useMemo(() => ({
    locale,
    messages: messagesByLocale[locale],
    theme,
    hideValues,
    setLocale,
    setTheme,
    toggleHideValues,
  }), [hideValues, locale, setLocale, setTheme, theme, toggleHideValues]);

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences() {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error("usePreferences must be used within PreferencesProvider");
  return value;
}
