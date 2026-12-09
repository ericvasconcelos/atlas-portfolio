"use client";
import styles from "./feature.module.css";
import { Card } from "@/shared/ui/card";
import { Table } from "@/shared/ui/table";

import Link from "next/link";
import { Button } from "@/shared/ui/button";
import { portfolioPath } from "../../shared/routes/portfolios";
import { isZeroDecimal } from "../../shared/ui/format";
import { usePortfolioOverviewData } from "./overview-data";

export function PortfolioOverview({ portfolioId }: { portfolioId: string }) {
  const overview = usePortfolioOverviewData();
  if (!overview?.dashboard || overview.dashboard.portfolio.id !== portfolioId) return null;

  const { dashboard, copy, moneyLabel, dateLabel } = overview;
  const { currency } = dashboard;
  return (
    <Card as="article" className={`panel metrics-panel overview-panel ${styles.scope}`}>
      <h1 id="valuation-heading" tabIndex={-1}>{dashboard.portfolio.name}</h1>
      <p className="supporting-copy">{copy.baseCurrency}: {dashboard.currency} · {copy.fictionalDemoData}</p>
      <div className="metric-grid metric-grid-three">
        <div><span>{copy.portfolioValue}</span><strong>{moneyLabel(dashboard.portfolio_value, currency)}</strong></div>
        <div><span>{copy.cash}</span><strong>{moneyLabel(dashboard.cash, currency)}</strong></div>
        <div><span>{copy.positionValue}</span><strong>{moneyLabel(dashboard.position_value, currency)}</strong></div>
      </div>
      {dashboard.completeness === "incomplete" && <p className="incomplete-message" role="status">{copy.incomplete}</p>}
      <div className="table-scroll" role="region" aria-label={copy.tableCaption} tabIndex={0}>
        <Table>
          <caption>{copy.tableCaption}</caption>
          <thead><tr><th scope="col">{copy.instrument}</th><th scope="col">{copy.quantity}</th><th scope="col">{copy.averageCost}</th><th scope="col">{copy.marketValue}</th><th scope="col">{copy.priceSource}</th><th scope="col">{copy.priceQuality}</th></tr></thead>
          <tbody>
            {dashboard.positions.length === 0 && <tr><td colSpan={6}>{copy.noEntries}</td></tr>}
            {dashboard.positions.map((position) => <tr key={position.instrument}>
              <th scope="row">{position.instrument}</th>
              <td>{position.quantity}</td>
              <td>{moneyLabel(position.average_cost, currency, 8)}</td>
              <td>{moneyLabel(position.market_value, currency)}</td>
              <td>{position.price ? `${position.price.source} · ${position.price.reference_date ? dateLabel(position.price.reference_date) : "—"} · v${position.price.version}` : copy.priceUnavailable}</td>
              <td>{position.price ? `${position.price.quality} · ${position.price.freshness === "stale" ? copy.stalePrice : copy.freshPrice}` : copy.priceUnavailable}</td>
            </tr>)}
          </tbody>
        </Table>
      </div>
      <div className="page-actions">
        <Button render={<Link href={`${portfolioPath(portfolioId, "activity")}#transaction-form`} />} className="button-link">
          {dashboard.positions.length === 0 && isZeroDecimal(dashboard.cash) ? copy.recordDeposit : copy.recordTransaction}
        </Button>
        <Link className="text-link" href={portfolioPath(portfolioId, "activity")}>{copy.viewActivity}</Link>
        <Link className="text-link" href={portfolioPath(portfolioId, "returns")}>{copy.explainReturns}</Link>
        <Link className="text-link" href={portfolioPath(portfolioId, "simulation")}>{copy.simulateTrade}</Link>
      </div>
    </Card>
  );
}
