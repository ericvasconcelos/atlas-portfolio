"use client";

import { useState } from "react";
import Link from "next/link";
import PortfolioApp from "./portfolio-app";
import { supportedLocales } from "../shared/i18n/config";
import { usePreferences } from "./preferences-provider";
import { WorkspaceHeaderPublisher, type WorkspaceHeaderInfo } from "./workspace-header-context";

function AtlasMark() {
  return (
    <svg className="atlas-mark" viewBox="0 0 36 36" aria-hidden="true">
      <path d="M18 3 33 30H3L18 3Z" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="m10 23 5-7 4 4 7-9" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="26" cy="11" r="2" fill="currentColor" />
    </svg>
  );
}

export default function AtlasAppShell({ children }: { children: React.ReactNode }) {
  const { locale, messages, theme, hideValues, setLocale, setTheme, toggleHideValues } = usePreferences();
  const [workspaceHeader, setWorkspaceHeader] = useState<WorkspaceHeaderInfo | null>(null);
  const copy = messages.app;

  return (
    <WorkspaceHeaderPublisher value={setWorkspaceHeader}>
      <main className="app-page">
        <a className="skip-link" href="#portfolio-workspace">{messages.skipToWorkspace}</a>
        <header className="site-header">
          <Link className="wordmark" href="/portfolios" aria-label={`atlas. ${messages.portfolioLabel} — ${copy.atlasHome}`}>
            <AtlasMark />
            <span className="brand">atlas<span>.</span></span>
            <span className="header-label">{messages.portfolioLabel}</span>
          </Link>
          {workspaceHeader && (
            <div className="site-header-workspace">
              <button
                ref={workspaceHeader.menuButtonRef}
                className="mobile-navigation-trigger header-menu-button"
                type="button"
                aria-label={workspaceHeader.navigationOpen ? workspaceHeader.closeNavigationLabel : workspaceHeader.openNavigationLabel}
                aria-expanded={workspaceHeader.navigationOpen}
                aria-controls="workspace-sidebar"
                onClick={workspaceHeader.onOpenNavigation}
              >
                {workspaceHeader.navigationOpen ? (
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
                ) : (
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
                )}
              </button>
              {workspaceHeader.portfolios.length > 0 && (
                <div className="portfolio-switcher header-portfolio-switcher">
                  <label className="sr-only" htmlFor="header-portfolio-select">{workspaceHeader.choosePortfolioLabel}</label>
                  <select
                    id="header-portfolio-select"
                    value={workspaceHeader.selectedPortfolioId}
                    onChange={(event) => workspaceHeader.onSelectPortfolio(event.target.value)}
                    aria-label={workspaceHeader.choosePortfolioLabel}
                  >
                    <option value="" disabled>{workspaceHeader.choosePortfolioLabel}</option>
                    {workspaceHeader.portfolios.map((portfolio) => <option key={portfolio.id} value={portfolio.id}>{portfolio.name}</option>)}
                  </select>
                </div>
              )}
              {workspaceHeader.baseCurrency && (
                <span className="header-currency"><span>{workspaceHeader.baseCurrencyLabel}</span><strong>{workspaceHeader.baseCurrency}</strong></span>
              )}
            </div>
          )}
          <div className="preference-controls" role="group" aria-label={copy.interfacePreferences}>
            <button
              className="preference-icon-button"
              type="button"
              onClick={toggleHideValues}
              aria-label={hideValues ? copy.showValues : copy.hideValues}
              aria-pressed={hideValues}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.5" />{hideValues && <path d="m4 4 16 16" />}</svg>
            </button>
            <label className="locale-control">
              <span className="sr-only">{copy.language}</span>
              <select value={locale} onChange={(event) => setLocale(event.target.value as typeof locale)} aria-label={copy.language}>
                {supportedLocales.map((supportedLocale) => <option key={supportedLocale} value={supportedLocale}>{supportedLocale}</option>)}
              </select>
            </label>
            <button
              className="theme-toggle-button"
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
            </button>
          </div>
        </header>
        <div id="portfolio-workspace" tabIndex={-1}>
          <PortfolioApp copy={copy} introduction={{ headline: messages.headline, intro: messages.intro, environment: messages.environment }} hideValues={hideValues} locale={locale}>{children}</PortfolioApp>
        </div>
      </main>
    </WorkspaceHeaderPublisher>
  );
}
