"use client";
import styles from "./feature.module.css";
import { Label } from "@/shared/ui/label";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";

import Link from "next/link";
import { type FormEvent, useState } from "react";
import { ApiError, localizedError } from "../../shared/api/client";
import { portfolioPath } from "../../shared/routes/portfolios";
import { compareDecimals, isWithinTolerance } from "../../shared/ui/format";
import { useActivePortfolio } from "../../workspace/active-portfolio";
import { usePortfolioRead } from "../../workspace/use-portfolio-read";
import { type Reconciliation, listReconciliations, recordMissingFee, recordReconciliation } from "./api";

type ReconciliationField = "statement_balance" | "tolerance";

function reconciliationErrorFields(error: unknown): ReconciliationField[] {
  if (!(error instanceof ApiError)) return [];
  const message = error.message.toLowerCase();
  if (message.includes("balance and tolerance")) return ["statement_balance", "tolerance"];
  if (message.includes("statement_balance") || message.includes("balance")) return ["statement_balance"];
  if (message.includes("tolerance")) return ["tolerance"];
  return [];
}

export function ReconciliationScreen({ portfolioId }: { portfolioId: string }) {
  const { portfolio, dashboard, csrf, copy, dateLabel, moneyLabel, setError, setNotice, expireSession, requestScope, refreshPortfolio, refreshing } = useActivePortfolio();
  const { result, loading } = usePortfolioRead(portfolioId, listReconciliations);
  const reconciliations = result?.items ?? [];
  const currency = dashboard?.currency ?? portfolio.base_currency;
  const [reconciliationFieldErrors, setReconciliationFieldErrors] = useState<Partial<Record<ReconciliationField, string>>>({});
  const [staleReconciliationIds, setStaleReconciliationIds] = useState<Set<string>>(() => new Set());

  async function createReconciliation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dashboard || dashboard.portfolio_id !== portfolioId) return;

    const scope = requestScope();
    const form = event.currentTarget;
    const data = new FormData(form);
    setReconciliationFieldErrors({});
    setError("");
    setNotice("");
    try {
      await recordReconciliation(portfolioId, csrf, {
        statement_balance: String(data.get("statement_balance")),
        tolerance: String(data.get("tolerance") || "0.01"),
        currency: dashboard.currency,
      });
      if (scope.isCurrent()) {
        form.reset();
        setNotice(copy.success);
      }
      if (scope.isSessionCurrent()) await refreshPortfolio(portfolioId);
    } catch (reason) {
      if (!scope.isCurrent()) return;
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      const fields = reconciliationErrorFields(reason);
      const message = localizedError(reason, copy);
      setError(fields.length ? "" : message);
      const nextErrors = Object.fromEntries(fields.map((field) => [field, message || copy.fieldError]));
      setReconciliationFieldErrors(nextErrors);
      const firstField = fields[0];
      if (firstField) {
        const id = firstField === "statement_balance" ? "statement-balance" : "reconciliation-tolerance";
        window.requestAnimationFrame(() => {
          if (scope.isCurrent()) document.getElementById(id)?.focus();
        });
      }
    }
  }

  async function applyFee(record: Reconciliation) {
    if (dashboard?.portfolio.version !== record.portfolio_version
        || compareDecimals(record.difference, record.tolerance) !== 1
        || staleReconciliationIds.has(record.id)) return;

    const scope = requestScope();
    setError("");
    setNotice("");
    try {
      await recordMissingFee(portfolioId, record.id, record.difference, csrf);
      if (scope.isCurrent()) setNotice(copy.success);
      if (scope.isSessionCurrent()) await refreshPortfolio(portfolioId);
    } catch (reason) {
      if (!scope.isCurrent()) return;
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      if (reason instanceof ApiError && /compare balances again/i.test(reason.message)) {
        setStaleReconciliationIds((current) => new Set(current).add(record.id));
        await refreshPortfolio(portfolioId);
      }
      if (scope.isCurrent()) setError(localizedError(reason, copy));
    }
  }

  return (
    <Card as="article" className={`panel reconciliation-panel ${styles.scope}`} aria-busy={loading || refreshing}>
      <h1 id="reconciliation-heading" tabIndex={-1}>{copy.reconcile}</h1>
      <div className="metric-grid reconciliation-metrics">
        <div><span>{copy.currentLedgerCash}</span><strong>{moneyLabel(dashboard?.cash, currency)}</strong></div>
      </div>
      <form className="stack-form" aria-labelledby="reconciliation-heading" onSubmit={createReconciliation}>
        <Label htmlFor="statement-balance">{copy.statementBalance}</Label>
        <Input id="statement-balance" name="statement_balance" type="number" min="0" step="any" inputMode="decimal" required placeholder={copy.statementBalancePlaceholder} aria-invalid={reconciliationFieldErrors.statement_balance ? true : undefined} aria-describedby={reconciliationFieldErrors.statement_balance ? "statement-balance-error" : undefined} onChange={() => {
          setReconciliationFieldErrors((current) => ({ ...current, statement_balance: undefined }));
          setError("");
        }} />
        {reconciliationFieldErrors.statement_balance && <span id="statement-balance-error" className="field-error">{reconciliationFieldErrors.statement_balance}</span>}
        <Label htmlFor="reconciliation-tolerance">{copy.tolerance}</Label>
        <Input id="reconciliation-tolerance" name="tolerance" type="number" min="0" step="any" inputMode="decimal" defaultValue="0.01" aria-invalid={reconciliationFieldErrors.tolerance ? true : undefined} aria-describedby={reconciliationFieldErrors.tolerance ? "reconciliation-tolerance-error" : undefined} onChange={() => {
          setReconciliationFieldErrors((current) => ({ ...current, tolerance: undefined }));
          setError("");
        }} />
        {reconciliationFieldErrors.tolerance && <span id="reconciliation-tolerance-error" className="field-error">{reconciliationFieldErrors.tolerance}</span>}
        <Button type="submit" disabled={refreshing || loading || dashboard?.portfolio_id !== portfolioId}>{copy.recordReconciliation}</Button>
      </form>
      <p><Link className="text-link" href={portfolioPath(portfolioId, "returns")}>{copy.explainReturns}</Link></p>
      {reconciliations.length > 0 && <div className="reconciliation-history">
        <h2>{copy.history}</h2>
        <ul>{[...reconciliations].reverse().map((record) => <li key={record.id}>
          <div>
            <strong>{dateLabel(record.as_of)}</strong>
            <p>{copy.ledgerBalance}: {moneyLabel(record.ledger_balance, record.currency)} · {copy.statementBalance}: {moneyLabel(record.statement_balance, record.currency)}</p>
            <p>{copy.difference}: {moneyLabel(record.difference, record.currency)} · {copy.tolerance}: {moneyLabel(record.tolerance, record.currency)} · {copy.revision}: {record.portfolio_version}</p>
            <p role="status">{record.adjustment_entry_id ? copy.adjustmentRecorded : staleReconciliationIds.has(record.id) || dashboard?.portfolio.version !== record.portfolio_version ? copy.reconciliationOutdated : isWithinTolerance(record.difference, record.tolerance) ? copy.withinTolerance : copy.outsideTolerance}</p>
          </div>
          {dashboard?.portfolio.version === record.portfolio_version && compareDecimals(record.difference, record.tolerance) === 1 && !record.adjustment_entry_id && !staleReconciliationIds.has(record.id) && <Button type="button" onClick={() => void applyFee(record)}>{copy.applyFee}</Button>}
          {record.adjustment_entry_id && <Link className="text-link" href={`${portfolioPath(portfolioId, "activity")}#entry-${encodeURIComponent(record.adjustment_entry_id)}`}>{copy.viewAdjustmentEntry}</Link>}
        </li>)}</ul>
      </div>}
    </Card>
  );
}
