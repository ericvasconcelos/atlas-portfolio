"use client";
import { Button } from "@/shared/ui/button";
import shellStyles from "./workspace-shell.module.css";
import { NativeSelect } from "@/shared/ui/native-select";

import { useEffect, useState } from "react";
import Link from "next/link";
import PortfolioApp from "./portfolio-app";
import { AtlasMark } from "../shared/brand/atlas-mark";
import { usePreferences } from "./preferences-provider";
import { PreferenceControls } from "./preference-controls";
import { WorkspaceHeaderPublisher, type WorkspaceHeaderInfo } from "./workspace-header-context";

export default function AtlasAppShell({ children }: { children: React.ReactNode }) {
  const { locale, messages, hideValues } = usePreferences();
  const [workspaceHeader, setWorkspaceHeader] = useState<WorkspaceHeaderInfo | null>(null);
  const copy = messages.app;

  useEffect(() => {
    document.title = `${copy.workspace} | Atlas Portfolio`;
  }, [copy.workspace]);

  return (
    <WorkspaceHeaderPublisher value={setWorkspaceHeader}>
      <main className={`app-page ${shellStyles.root}`}>
        <a className="skip-link" href="#portfolio-workspace">{messages.skipToWorkspace}</a>
        <header className="site-header">
          <Link className="wordmark" href="/portfolios" aria-label={`atlas. ${messages.portfolioLabel} — ${copy.atlasHome}`}>
            <AtlasMark />
            <span className="brand">atlas<span>.</span></span>
            <span className="header-label">{messages.portfolioLabel}</span>
          </Link>
          {workspaceHeader && (
            <div className="site-header-workspace">
              <Button
                ref={workspaceHeader.menuButtonRef}
                className="mobile-navigation-trigger header-menu-button" variant="ghost" size="icon"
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
              </Button>
              {workspaceHeader.portfolios.length > 0 && (
                <div className="portfolio-switcher header-portfolio-switcher">
                  <label className="sr-only" htmlFor="header-portfolio-select">{workspaceHeader.choosePortfolioLabel}</label>
                  <NativeSelect
                    className="w-fit"
                    id="header-portfolio-select"
                    value={workspaceHeader.selectedPortfolioId}
                    onChange={(event) => workspaceHeader.onSelectPortfolio(event.target.value)}
                    aria-label={workspaceHeader.choosePortfolioLabel}
                  >
                    <option value="" disabled>{workspaceHeader.choosePortfolioLabel}</option>
                    {workspaceHeader.portfolios.map((portfolio) => <option key={portfolio.id} value={portfolio.id}>{portfolio.name}</option>)}
                  </NativeSelect>
                </div>
              )}
              {workspaceHeader.baseCurrency && (
                <span className="header-currency"><span>{workspaceHeader.baseCurrencyLabel}</span><strong>{workspaceHeader.baseCurrency}</strong></span>
              )}
            </div>
          )}
          <PreferenceControls includeHideValues />
        </header>
        <div id="portfolio-workspace" tabIndex={-1}>
          <PortfolioApp copy={copy} hideValues={hideValues} locale={locale}>{children}</PortfolioApp>
        </div>
      </main>
    </WorkspaceHeaderPublisher>
  );
}
