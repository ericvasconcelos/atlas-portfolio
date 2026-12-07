import Link from "next/link";
import PortfolioApp from "./portfolio-app";
import { messages } from "./i18n/config";

export default function AtlasPage() {
  return (
    <main>
      <a className="skip-link" href="#portfolio-workspace">{messages.skipToWorkspace}</a>
      <header className="site-header">
        <Link className="wordmark" href="/portfolios" aria-label="Atlas Portfolio home">
          <span className="brand">atlas<span>.</span></span>
          <span className="header-label">{messages.portfolioLabel}</span>
        </Link>
      </header>
      <div id="portfolio-workspace" tabIndex={-1}>
        <PortfolioApp
          copy={messages.app}
          introduction={{
            headline: messages.headline,
            intro: messages.intro,
            environment: messages.environment,
          }}
        />
      </div>
      <footer>
        Atlas Portfolio <span>{messages.demoData}</span>
      </footer>
    </main>
  );
}
