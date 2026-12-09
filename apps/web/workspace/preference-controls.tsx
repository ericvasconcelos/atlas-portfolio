"use client";
import { Button } from "@/shared/ui/button";
import { NativeSelect } from "@/shared/ui/native-select";
import styles from "./preferences.module.css";

import { supportedLocales } from "../shared/i18n/config";
import { usePreferences } from "./preferences-provider";

export function PreferenceControls({ includeHideValues = false }: { includeHideValues?: boolean }) {
  const { locale, messages, theme, hideValues, setLocale, setTheme, toggleHideValues } = usePreferences();
  const copy = messages.app;

  return (
    <div className={`preference-controls ${styles.scope}`} role="group" aria-label={copy.interfacePreferences}>
      {includeHideValues && (
        <Button
          className="preference-icon-button" variant="outline" size="icon"
          type="button"
          onClick={toggleHideValues}
          aria-label={hideValues ? copy.showValues : copy.hideValues}
          aria-pressed={hideValues}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.5" />{hideValues && <path d="m4 4 16 16" />}</svg>
        </Button>
      )}
      <label className="locale-control">
        <span className="sr-only">{copy.language}</span>
        <NativeSelect className="w-fit" value={locale} onChange={(event) => setLocale(event.target.value as typeof locale)} aria-label={copy.language}>
          {supportedLocales.map((supportedLocale) => <option key={supportedLocale} value={supportedLocale}>{supportedLocale}</option>)}
        </NativeSelect>
      </label>
      <Button
        className="theme-toggle-button" variant="outline" size="icon"
        type="button"
        data-tooltip={`${copy.theme}: ${theme === "dark" ? copy.themeDark : copy.themeLight}`}
        aria-label={`${copy.theme}: ${theme === "dark" ? copy.themeDark : copy.themeLight}`}
        aria-pressed={theme === "dark"}
        onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
      >
        {theme === "dark" ? (
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 15.3A8.4 8.4 0 0 1 8.7 3.8 8.6 8.6 0 1 0 20.2 15.3Z" /></svg>
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></svg>
        )}
      </Button>
    </div>
  );
}
