import PortfolioApp from "./portfolio-app";
import { changeLocale } from "./i18n/actions";
import { localeLabels, messages } from "./i18n/config";
import { getLocale } from "./i18n/server";

export default async function HomePage() {
  const locale = await getLocale();
  const copy = messages[locale];

  return (
    <main>
      <header>
        <div className="wordmark">
          <span className="brand">atlas<span>.</span></span>
          <span className="header-label">{copy.portfolioLabel}</span>
        </div>
        <form className="language-picker" action={changeLocale} key={locale}>
          <label htmlFor="locale">{copy.language}</label>
          <select id="locale" name="locale" defaultValue={locale}>
            {Object.entries(localeLabels).map(([value, label]) => <option key={value} value={value} lang={value}>{label}</option>)}
          </select>
          <button type="submit">{copy.applyLanguage}</button>
        </form>
      </header>
      <section>
        <p className="eyebrow">A considered view of your money</p>
        <h1>{copy.headline}</h1>
        <p className="intro">{copy.intro}</p>
        <p className="note">{copy.environment}</p>
      </section>
      <PortfolioApp copy={copy.app} />
      <footer>
        Atlas Portfolio <span>{copy.demoData}</span>
      </footer>
    </main>
  );
}

