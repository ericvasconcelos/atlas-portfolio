"use client";
import styles from "./feature.module.css";
import { Card } from "@/shared/ui/card";
import { Table } from "@/shared/ui/table";

import { useEffect, useState } from "react";
import { ApiError, localizedError } from "../../shared/api/client";
import { SkeletonMetrics, SkeletonTable } from "../../shared/ui/skeleton-compositions";
import { useActivePortfolio } from "../../workspace/active-portfolio";
import { getAttributionExample, type AttributionExample } from "./api";

export function ReturnsScreen({ portfolioId }: { portfolioId: string }) {
  const { portfolio, copy, moneyLabel, expireSession, readRevision, requestScope, setError } = useActivePortfolio();
  const [example, setExample] = useState<AttributionExample | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const isSelected = portfolio.id === portfolioId;

  useEffect(() => {
    if (!isSelected) return;
    const scope = requestScope();
    let active = true;
    setLoading(true);
    getAttributionExample()
      .then((result) => {
        if (active && scope.isCurrent()) setExample(result);
      })
      .catch((reason) => {
        if (!active || !scope.isCurrent()) return;
        if (reason instanceof ApiError && reason.status === 401) {
          expireSession();
          setError(localizedError(reason, copy));
          return;
        }
        setError(localizedError(reason, copy), () => {
          setError("");
          setReloadKey((key) => key + 1);
        });
      })
      .finally(() => {
        if (active && scope.isCurrent()) setLoading(false);
      });
    return () => { active = false; };
  }, [copy, expireSession, isSelected, portfolioId, readRevision, reloadKey, requestScope, setError]);

  if (!isSelected) return null;

  return (
    <Card as="article" className={`panel returns-panel ${styles.scope}`} aria-busy={loading}>
      <h1 id="returns-heading" tabIndex={-1}>{copy.explainReturns}</h1>
      <p className="supporting-copy"><strong>{copy.syntheticExample}.</strong> {copy.fictionalAttributionNotice}</p>

      {loading && !example && <div className="page-skeleton-inline" aria-hidden="true">
        <SkeletonMetrics />
        <SkeletonTable rows={5} columns={4} />
      </div>}
      {example && <>
        <p className="supporting-copy">{copy.attributionMethod}: {example.method}</p>
        {example.completeness === "incomplete" && <p className="incomplete-message" role="status">{copy.attributionIncomplete}: {example.gaps.join(", ")}</p>}
        <div className="metric-grid metric-grid-three">
          <div><span>{copy.openingPortfolioValue}</span><strong>{moneyLabel(example.opening_portfolio_value, example.base_currency)}</strong></div>
          <div><span>{copy.closingPortfolioValue}</span><strong>{moneyLabel(example.closing_portfolio_value, example.base_currency)}</strong></div>
          <div><span>{copy.investmentGain}</span><strong>{moneyLabel(example.investment_gain, example.base_currency)}</strong></div>
        </div>
        <p className="supporting-copy">{copy.externalFlowExplanation}: {moneyLabel(example.flow_input.value, example.flow_input.currency)} ({example.flow_input.timing}). {copy.externalFlowNotGain}</p>
        <div className="table-scroll" role="region" aria-label={copy.attributionComponents} tabIndex={0}>
          <Table>
            <caption>{copy.attributionComponents}</caption>
            <thead>
              <tr>
                <th scope="col">{copy.component}</th>
                <th scope="col">{copy.calculation}</th>
                <th scope="col">{copy.amount}</th>
                <th scope="col">{copy.evidence}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">{copy.priceEffect}</th>
                <td>q × (P1 − P0) × FX0</td>
                <td>{moneyLabel(example.price_effect, example.base_currency)}</td>
                <td>{example.start_price.source} v{example.start_price.version} → {example.end_price.source} v{example.end_price.version}</td>
              </tr>
              <tr>
                <th scope="row">{copy.fxEffect}</th>
                <td>q × P1 × (FX1 − FX0)</td>
                <td>{moneyLabel(example.fx_effect, example.base_currency)}</td>
                <td>{example.start_fx.source} v{example.start_fx.version} → {example.end_fx.source} v{example.end_fx.version}</td>
              </tr>
              <tr>
                <th scope="row">{copy.feeEffect}</th>
                <td>{copy.feesDeducted}</td>
                <td>{moneyLabel(example.fee_effect, example.base_currency)}</td>
                <td>{example.fee_input.source}</td>
              </tr>
              <tr>
                <th scope="row">{copy.incomeEffect}</th>
                <td>{copy.explicitIncomeAssumption}</td>
                <td>{moneyLabel(example.income_effect, example.base_currency)}</td>
                <td>{example.income_input.source}</td>
              </tr>
              <tr>
                <th scope="row">{copy.investmentGain}</th>
                <td>{copy.additiveNetGain}</td>
                <td>{moneyLabel(example.investment_gain, example.base_currency)}</td>
                <td>{copy.investmentGainExcludesFlows}</td>
              </tr>
            </tbody>
          </Table>
        </div>
        <p className="supporting-copy">{copy.portfolioValueChange}: {moneyLabel(example.portfolio_value_change, example.base_currency)} · {copy.externalFlowTotal}: {moneyLabel(example.external_flow_total, example.base_currency)} · {copy.quantity}: {example.quantity}</p>
        <p className="supporting-copy">{copy.fxDirection}: USD/BRL {example.start_fx.value} and {example.end_fx.value} mean BRL per USD.</p>
        {example.missing_fx_example.investment_gain === null && <div className="incomplete-message" role="status">
          <strong>{copy.missingFxExample}</strong>
          <p>{copy.missingFxWithholdsGain} ({example.missing_fx_example.gaps.join(", ")}).</p>
        </div>}
      </>}
    </Card>
  );
}
