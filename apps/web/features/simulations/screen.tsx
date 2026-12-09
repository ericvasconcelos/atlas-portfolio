"use client";
import styles from "./feature.module.css";
import { Label } from "@/shared/ui/label";
import { Alert } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Table } from "@/shared/ui/table";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, localizedError } from "../../shared/api/client";
import type { Messages } from "../../shared/i18n/config";
import { portfolioPath } from "../../shared/routes/portfolios";
import { SkeletonMetrics, SkeletonTable } from "../../shared/ui/skeleton-compositions";
import { useActivePortfolio } from "../../workspace/active-portfolio";
import { latestJobFromSession, rememberLatestJob } from "../../workspace/job-recovery";
import { useReportSubmission } from "../reports";
import { readSimulation, replaySimulationJob, submitSimulation, type SimulationDraft, type SimulationJob } from "./api";
import { useSimulationWorkflow } from "./workflow";

function simulationStatus(status: SimulationJob["status"], copy: Messages["app"]) {
  switch (status) {
    case "queued": return copy.simulationPreparing;
    case "processing": return copy.simulationProcessing;
    case "completed": return `${copy.simulationStatus}: ${copy.statusCompleted}`;
    case "failed": return `${copy.simulationStatus}: ${copy.statusFailed}`;
    case "expired": return `${copy.simulationStatus}: ${copy.statusExpired}`;
  }
}

export function SimulationScreen({ portfolioId, jobId }: { portfolioId: string; jobId?: string }) {
  const router = useRouter();
  const { portfolio, dashboard, assets, copy, csrf, moneyLabel, refreshing, expireSession, requestScope, setError, setNotice } = useActivePortfolio();
  const { draft, setDraft } = useSimulationWorkflow();
  const [job, setJob] = useState<SimulationJob | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const { createReport, submitting: reportSubmitting } = useReportSubmission(portfolioId);
  const simulationJob = job?.id === jobId && job?.portfolio_id === portfolioId ? job : null;
  const result = simulationJob?.result;
  const currency = dashboard?.currency ?? portfolio.base_currency;
  const simulationAssets = assets.filter((asset) => asset.currency === currency);
  const instrument = simulationAssets.some((asset) => asset.symbol === draft.instrument) ? draft.instrument : simulationAssets[0]?.symbol ?? "";

  useEffect(() => {
    if (jobId) return;
    const latestJobId = latestJobFromSession(portfolioId, "simulation");
    if (latestJobId) router.replace(`${portfolioPath(portfolioId, "simulation")}/${encodeURIComponent(latestJobId)}`);
  }, [jobId, portfolioId, router]);

  useEffect(() => {
    if (!jobId) return;
    const scope = requestScope();
    let active = true;
    let timer: number;
    async function poll(id: string) {
      if (!active || !scope.isCurrent()) return;
      try {
        const next = await readSimulation(portfolioId, id);
        if (!active || !scope.isCurrent()) return;
        if (next.id !== id || next.portfolio_id !== portfolioId) {
          setError(copy.resourceUnavailable);
          return;
        }
        setJob(next);
        setError("");
        if (next.status !== "queued" && next.status !== "processing") return;
      } catch (reason) {
        if (!active || !scope.isCurrent()) return;
        if (reason instanceof ApiError && reason.status === 401) {
          expireSession();
          return;
        }
        setError(localizedError(reason, copy));
        if (reason instanceof ApiError && reason.status < 500 && reason.status !== 429) return;
      }
      timer = window.setTimeout(() => void poll(id), 1000);
    }
    void poll(jobId);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [copy, expireSession, jobId, portfolioId, requestScope, setError]);

  async function runSimulation(submit: () => Promise<SimulationJob>) {
    if (submittingRef.current) return;
    const scope = requestScope();
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const next = await submit();
      if (scope.isSessionCurrent()) rememberLatestJob(portfolioId, "simulation", next.id);
      if (!scope.isCurrent()) return;
      setJob(next);
      setNotice(copy.simulationAccepted);
      router.push(`${portfolioPath(portfolioId, "simulation")}/${encodeURIComponent(next.id)}`);
    } catch (reason) {
      if (!scope.isCurrent()) return;
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      setError(localizedError(reason, copy));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  function createSimulation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runSimulation(() => submitSimulation(portfolioId, { ...draft, instrument, fees: draft.fees || "0" }, csrf));
  }

  function replaySimulation() {
    if (simulationJob?.status !== "completed") return;
    void runSimulation(() => replaySimulationJob(portfolioId, simulationJob.id, csrf));
  }

  function updateDraft<K extends keyof SimulationDraft>(field: K, value: SimulationDraft[K]) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  return (
    <Card as="article" className={`panel simulation-panel ${styles.scope}`} aria-busy={refreshing || submitting || Boolean(simulationJob && ["queued", "processing"].includes(simulationJob.status))}>
      <h1 id="simulation-heading" tabIndex={-1}>{copy.simulateTrade}</h1>
      <p className="supporting-copy">{copy.simulationFrozenInputs}</p>
      {dashboard && <p className="supporting-copy">{copy.currentPortfolioRevision}: {dashboard.portfolio.version} · {copy.cash}: {moneyLabel(dashboard.cash, currency)}</p>}
      <form className="stack-form" aria-labelledby="simulation-heading" onSubmit={createSimulation}>
        <Label htmlFor="simulation-kind">{copy.entryType}</Label>
        <NativeSelect id="simulation-kind" name="kind" value={draft.kind} onChange={(event) => updateDraft("kind", event.target.value as SimulationDraft["kind"])} required>
          <option value="purchase">{copy.purchase}</option>
          <option value="sale">{copy.sale}</option>
        </NativeSelect>
        <Label htmlFor="simulation-instrument">{copy.instrument}</Label>
        <NativeSelect id="simulation-instrument" name="instrument" value={instrument} onChange={(event) => updateDraft("instrument", event.target.value)} required disabled={!simulationAssets.length}>
          {simulationAssets.map((asset) => <option key={asset.symbol} value={asset.symbol}>{asset.symbol} · {asset.name} · {asset.currency}</option>)}
        </NativeSelect>
        {!simulationAssets.length && <span className="field-help">{copy.noSimulationAssets}</span>}
        <Label htmlFor="simulation-quantity">{copy.quantity}</Label>
        <Input id="simulation-quantity" name="quantity" type="text" value={draft.quantity} onChange={(event) => updateDraft("quantity", event.target.value)} inputMode="decimal" required placeholder={copy.simulationQuantityPlaceholder} />
        <Label htmlFor="simulation-fees">{copy.fees}</Label>
        <Input id="simulation-fees" name="fees" type="text" inputMode="decimal" value={draft.fees} onChange={(event) => updateDraft("fees", event.target.value)} required />
        <p className="field-help">{copy.simulationFeeHelp}</p>
        <Button type="submit" disabled={submitting || refreshing || !simulationAssets.length}>{submitting ? copy.simulationSubmitting : copy.runSimulation}</Button>
      </form>
      {jobId && <section className="simulation-result" aria-labelledby="simulation-result-heading">
        <h2 id="simulation-result-heading">{copy.simulationResult}</h2>
        {!simulationJob && <div className="page-skeleton-inline" aria-hidden="true"><SkeletonMetrics /><SkeletonTable rows={4} columns={3} /></div>}
        {simulationJob && <>
          <p role="status">{simulationStatus(simulationJob.status, copy)}</p>
          {simulationJob.failure_code && <Alert variant="destructive" className="error-message">{simulationJob.failure_code}</Alert>}
          {result && <>
            <p className={result.outcome === "accepted" ? "success-message" : result.outcome === "rejected" ? "error-message" : "incomplete-message"} role="status">{result.explanation}</p>
            {result.rule_code && <p className="supporting-copy">{copy.simulationRule}: {result.rule_code}</p>}
            <div className="metric-grid metric-grid-three">
              <div><span>{copy.cashBefore}</span><strong>{moneyLabel(result.cash_before, result.currency)}</strong></div>
              <div><span>{copy.cashAfter}</span><strong>{moneyLabel(result.cash_after, result.currency)}</strong></div>
              <div><span>{copy.fees}</span><strong>{moneyLabel(result.fees, result.currency)}</strong></div>
            </div>
            <div className="table-scroll" role="region" aria-label={copy.simulationPositionChanges} tabIndex={0}>
              <Table>
                <caption>{copy.simulationPositionChanges}</caption>
                <thead><tr><th scope="col">{copy.metric}</th><th scope="col">{copy.before}</th><th scope="col">{copy.after}</th></tr></thead>
                <tbody>
                  <tr><th scope="row">{copy.quantity}</th><td>{result.quantity_before}</td><td>{result.quantity_after ?? "—"}</td></tr>
                  <tr><th scope="row">{copy.unitPrice}</th><td>{moneyLabel(result.unit_price, result.currency, 10)}</td><td>—</td></tr>
                  <tr><th scope="row">{copy.tradeValue}</th><td>—</td><td>{moneyLabel(result.gross_value, result.currency)}</td></tr>
                  <tr><th scope="row">{copy.positionValue}</th><td>{moneyLabel(result.position_value_before, result.currency)}</td><td>{moneyLabel(result.position_value_after, result.currency)}</td></tr>
                  <tr><th scope="row">{copy.portfolioValue}</th><td>{moneyLabel(result.portfolio_value_before, result.currency)}</td><td>{moneyLabel(result.portfolio_value_after, result.currency)}</td></tr>
                </tbody>
              </Table>
            </div>
            <div className="table-scroll" role="region" aria-label={copy.simulationConcentration} tabIndex={0}>
              <Table>
                <caption>{copy.simulationConcentration}</caption>
                <thead><tr><th scope="col">{copy.instrument}</th><th scope="col">{copy.before}</th><th scope="col">{copy.after}</th></tr></thead>
                <tbody>{[...new Set([...Object.keys(result.concentration_before), ...Object.keys(result.concentration_after)])].map((symbol) => (
                  <tr key={symbol}><th scope="row">{symbol}</th><td>{result.concentration_before[symbol] ?? "0.00000000"}%</td><td>{result.concentration_after[symbol] ?? "0.00000000"}%</td></tr>
                ))}</tbody>
              </Table>
            </div>
            <p className="supporting-copy">{copy.simulationRunId}: {simulationJob.id}</p>
            {simulationJob.replay_of && simulationJob.status === "completed" && <p role="status" className={simulationJob.result_matches_replay ? "success-message" : "incomplete-message"}>{simulationJob.result_matches_replay ? copy.simulationReplayMatched : copy.simulationReplayMismatch}</p>}
            {simulationJob.status === "completed" && <Button type="button" disabled={submitting} onClick={() => void replaySimulation()}>{copy.repeatSimulationInputs}</Button>}
            {simulationJob.status === "completed" && <Button type="button" disabled={reportSubmitting} onClick={() => void createReport(simulationJob.id)}>{reportSubmitting ? copy.reportSubmitting : copy.generateReport}</Button>}
          </>}
        </>}
      </section>}
    </Card>
  );
}
