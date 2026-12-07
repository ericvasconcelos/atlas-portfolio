"use client";

import Link from "next/link";
import { createContext, useContext, type FormEvent } from "react";
import type { Messages } from "../../shared/i18n/config";
import { portfolioPath } from "../../shared/routes/portfolios";
import type { CreatePortfolio, Portfolio } from "./api";

type PortfolioIndexData = {
  portfolios: Portfolio[];
  copy: Messages["app"];
  busy: boolean;
  onCreate: (body: CreatePortfolio) => Promise<boolean>;
};

const PortfolioIndexContext = createContext<PortfolioIndexData | null>(null);

export const PortfolioIndexProvider = PortfolioIndexContext.Provider;

export function PortfolioIndex() {
  const index = useContext(PortfolioIndexContext);
  if (!index) return null;

  const { portfolios, copy, busy, onCreate } = index;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const created = await onCreate({
      name: String(data.get("name")),
      base_currency: String(data.get("base_currency")),
    });
    if (created) form.reset();
  }

  return (
    <div className="portfolio-index">
      <h1 id="portfolio-list-heading" tabIndex={-1}>{copy.portfolios}</h1>
      <article className="panel portfolio-panel">
        <p className="eyebrow">{copy.workspace}</p>
        <h2 id="portfolio-heading" tabIndex={-1}>{copy.createPortfolio}</h2>
        <form className="stack-form" aria-labelledby="portfolio-heading" onSubmit={submit}>
          <label htmlFor="portfolio-name">{copy.portfolioName}</label>
          <input id="portfolio-name" name="name" required minLength={2} maxLength={80} />
          <label htmlFor="portfolio-currency">{copy.currency}</label>
          <select id="portfolio-currency" name="base_currency" defaultValue="BRL">
            <option value="BRL">BRL — {copy.brazilianReal}</option>
            <option value="USD">USD — {copy.usDollar}</option>
          </select>
          <button type="submit" disabled={busy}>{copy.createPortfolio}</button>
        </form>
      </article>
      <article className="panel portfolio-list-panel">
        <h2>{copy.availablePortfolios}</h2>
        {portfolios.length > 0
          ? <ul className="portfolio-list">
              {portfolios.map((portfolio) => (
                <li key={portfolio.id}>
                  <Link href={portfolioPath(portfolio.id)}>
                    <span>{portfolio.name}</span>
                    <span className="portfolio-currency">{copy.baseCurrency}: {portfolio.base_currency}</span>
                  </Link>
                </li>
              ))}
            </ul>
          : <p className="supporting-copy">{copy.noPortfolio}</p>}
      </article>
    </div>
  );
}
