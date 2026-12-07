import PortfolioApp from "./portfolio-app";
import { messages } from "./i18n/config";

export default function HomePage() {
  const copy = messages;
  return (
    <main>
      <a className="skip-link" href="#portfolio-workspace">{copy.skipToWorkspace}</a>
      <header>
        <div className="wordmark">
          <span className="brand">atlas<span>.</span></span>
          <span className="header-label">{copy.portfolioLabel}</span>
        </div>
      </header>
      <section>
        <p className="eyebrow">A considered view of your money</p>
        <h1>{copy.headline}</h1>
        <p className="intro">{copy.intro}</p>
        <p className="note">{copy.environment}</p>
      </section>
      <div id="portfolio-workspace" tabIndex={-1}>
        <PortfolioApp copy={copy.app} />
      </div>
      <footer>
        Atlas Portfolio <span>{copy.demoData}</span>
      </footer>
    </main>
  );
}

