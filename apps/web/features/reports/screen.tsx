"use client";
import styles from "./feature.module.css";
import { Alert } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, localizedError } from "../../shared/api/client";
import type { Messages } from "../../shared/i18n/config";
import { portfolioPath } from "../../shared/routes/portfolios";
import { SkeletonMetrics } from "../../shared/ui/skeleton-compositions";
import { useActivePortfolio } from "../../workspace/active-portfolio";
import { latestJobFromSession } from "../../workspace/job-recovery";
import { fetchReportDownload, readReport, retryReportJob, type ReportJob } from "./api";
import { useReportSubmission } from "./index";

type ScenarioReportManifest = {
  manifest: {
    portfolio_revision: number;
    period: { as_of: string; knowledge_cutoff: string };
    source_simulation_id: string;
    calculation_version: string;
    source_calculation_version: string;
    sources: { prices: Array<{ id: string; source: string; version: number }>; fx_observation_ids: string[] };
    assumptions: string[];
    data_gaps: string[];
  };
  manifest_sha256: string;
};

function isPending(status: ReportJob["status"] | undefined) {
  return status === "queued" || status === "processing";
}

function reportStatus(status: ReportJob["status"], copy: Messages["app"]) {
  switch (status) {
    case "queued": return copy.reportPreparing;
    case "processing": return copy.reportProcessing;
    case "completed": return copy.reportReady;
    case "failed": return copy.reportFailed;
    case "expired": return copy.reportExpired;
  }
}

function reportFilename(contentDisposition: string, reportId: string) {
  const encodedFilename = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const plainFilename = contentDisposition.match(/filename="?([^";]+)"?/i)?.[1];
  return decodeURIComponent(encodedFilename ?? plainFilename ?? `atlas-scenario-report-${reportId}.json`).replace(/[\\/]/g, "_");
}

function saveDownload(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function ReportScreen({ portfolioId, reportId }: { portfolioId: string; reportId?: string }) {
  return <ReportDetails key={reportId ?? portfolioId} portfolioId={portfolioId} reportId={reportId} />;
}

function ReportDetails({ portfolioId, reportId }: { portfolioId: string; reportId?: string }) {
  const router = useRouter();
  const { copy, csrf, dateLabel, refreshing, expireSession, requestScope, setError, setNotice } = useActivePortfolio();
  const { createReport, submitting: creatingReport } = useReportSubmission(portfolioId);
  const [reportJob, setReportJob] = useState<ReportJob | null>(null);
  const [retryingReport, setRetryingReport] = useState(false);
  const [reportDownloading, setReportDownloading] = useState(false);
  const [reportDownloadError, setReportDownloadError] = useState(false);
  const [reportDetailLoading, setReportDetailLoading] = useState(Boolean(reportId));
  const [reportDetailError, setReportDetailError] = useState(false);
  const [reportReloadKey, setReportReloadKey] = useState(0);
  const reportDownloadButtonRef = useRef<HTMLButtonElement>(null);
  const regenerateReportButtonRef = useRef<HTMLButtonElement>(null);
  const [expiryFocusRequest, setExpiryFocusRequest] = useState(0);
  const handledExpiryFocusRequest = useRef(0);
  const reportSubmitting = creatingReport || retryingReport;
  const reportManifest = reportJob ? reportJob.input_manifest as unknown as ScenarioReportManifest : null;
  const expiresAt = reportJob?.status === "completed" ? reportJob.expires_at : null;

  const markReportExpired = useCallback((job: ReportJob, focusRegeneration: boolean) => {
    if (focusRegeneration) setExpiryFocusRequest((request) => request + 1);
    setReportJob((current) => current?.status === "expired" ? current : job);
  }, []);

  const updateReport = useCallback((job: ReportJob) => {
    if (job.status === "expired") {
      markReportExpired(job, document.activeElement === reportDownloadButtonRef.current);
    } else {
      setReportJob((current) => current?.status === "expired" ? current : job);
    }
  }, [markReportExpired]);

  useEffect(() => {
    if (reportId) return;
    const latestReportId = latestJobFromSession(portfolioId, "report");
    if (latestReportId) router.replace(`${portfolioPath(portfolioId, "reports")}/${encodeURIComponent(latestReportId)}`);
  }, [portfolioId, reportId, router]);

  useEffect(() => {
    if (!reportId) return;
    const scope = requestScope();
    let active = true;
    let timer: number;
    async function poll(id: string) {
      if (!active || !scope.isCurrent()) return;
      try {
        const job = await readReport(portfolioId, id);
        if (!active || !scope.isCurrent()) return;
        if (job.id !== id || job.portfolio_id !== portfolioId) {
          setReportDetailError(true);
          setReportDetailLoading(false);
          return;
        }
        updateReport(job);
        setReportDetailError(false);
        setReportDetailLoading(false);
        setError("");
        if (!isPending(job.status)) return;
      } catch (reason) {
        if (!active || !scope.isCurrent()) return;
        setReportDetailLoading(false);
        if (reason instanceof ApiError && reason.status === 401) {
          expireSession();
          return;
        }
        setReportJob(null);
        setReportDetailError(true);
        if (reason instanceof ApiError && reason.status < 500 && reason.status !== 429) return;
      }
      timer = window.setTimeout(() => void poll(id), 1000);
    }
    void poll(reportId);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [expireSession, portfolioId, reportId, reportReloadKey, requestScope, setError, updateReport]);

  useEffect(() => {
    if (!reportId || !expiresAt) return;
    const id = reportId;
    const scope = requestScope();
    let active = true;
    let inFlight = false;
    let timer: number;

    function scheduleExpiryCheck(expiresAt: string) {
      window.clearTimeout(timer);
      const untilExpiry = Date.parse(expiresAt) - Date.now();
      const delay = !Number.isFinite(untilExpiry) || untilExpiry <= 0
        ? 30_000
        : Math.max(1000, Math.min(untilExpiry, 2_147_000_000));
      timer = window.setTimeout(() => void refreshExpiryStatus(), delay);
    }

    async function refreshExpiryStatus() {
      if (!active || inFlight || !scope.isCurrent()) return;
      inFlight = true;
      try {
        const job = await readReport(portfolioId, id);
        if (!active || !scope.isCurrent() || job.id !== id || job.portfolio_id !== portfolioId) return;
        updateReport(job);
        if (job.status === "completed" && job.expires_at) scheduleExpiryCheck(job.expires_at);
      } catch (reason) {
        if (!active || !scope.isCurrent()) return;
        if (reason instanceof ApiError && reason.status === 401) {
          expireSession();
          return;
        }
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void refreshExpiryStatus(), 5000);
      } finally {
        inFlight = false;
      }
    }

    function refreshOnVisibility() {
      if (!document.hidden) void refreshExpiryStatus();
    }

    scheduleExpiryCheck(expiresAt);
    document.addEventListener("visibilitychange", refreshOnVisibility);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshOnVisibility);
    };
  }, [expireSession, expiresAt, portfolioId, reportId, requestScope, updateReport]);

  useEffect(() => {
    if (reportJob?.status === "expired" && expiryFocusRequest > handledExpiryFocusRequest.current) {
      handledExpiryFocusRequest.current = expiryFocusRequest;
      regenerateReportButtonRef.current?.focus();
    }
  }, [expiryFocusRequest, reportJob?.status]);

  async function retryReport() {
    if (!reportId || reportJob?.status !== "failed" || reportSubmitting) return;
    const scope = requestScope();
    setRetryingReport(true);
    setError("");
    try {
      const job = await retryReportJob(portfolioId, reportId, csrf);
      if (!scope.isCurrent()) return;
      updateReport(job);
      setReportReloadKey((value) => value + 1);
      setNotice(copy.reportAccepted);
    } catch (reason) {
      if (!scope.isCurrent()) return;
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      setError(localizedError(reason, copy));
    } finally {
      setRetryingReport(false);
    }
  }

  async function downloadReport() {
    if (!reportJob || reportJob.status !== "completed" || reportDownloading) return;
    const scope = requestScope();
    setReportDownloading(true);
    setReportDownloadError(false);
    try {
      const response = await fetchReportDownload(portfolioId, reportJob.id);
      if (!scope.isCurrent()) return;
      if (response.status === 410) {
        markReportExpired({ ...reportJob, status: "expired" }, true);
        return;
      }
      if (response.status === 401) {
        expireSession();
        return;
      }
      if (!response.ok) {
        setReportDownloadError(true);
        return;
      }
      const filename = reportFilename(response.headers.get("content-disposition") ?? "", reportJob.id);
      const blob = await response.blob();
      if (scope.isCurrent()) saveDownload(blob, filename);
    } catch {
      if (scope.isCurrent()) setReportDownloadError(true);
    } finally {
      setReportDownloading(false);
    }
  }

  function reloadReport() {
    setReportDetailError(false);
    setReportDetailLoading(true);
    setReportReloadKey((value) => value + 1);
  }

  return (
    <Card as="article" className={`panel report-panel ${styles.scope}`} aria-busy={refreshing || reportSubmitting || isPending(reportJob?.status)}>
      <h1 id="reports-heading" tabIndex={-1}>{copy.scenarioReport}</h1>
      <p className="supporting-copy">{copy.reportScope}</p>
      {!reportId && <p><Link className="text-link" href={portfolioPath(portfolioId, "simulation")}>{copy.openSimulation}</Link></p>}
      {reportId && !reportJob && reportDetailLoading && <div className="page-skeleton-inline" aria-hidden="true"><SkeletonMetrics count={2} /><div className="page-skeleton-report-manifest">{Array.from({ length: 5 }, (_, index) => <div key={index}><i /><span /></div>)}</div></div>}
      {reportDetailError && <Alert variant="destructive" className="error-message"><p>{copy.reportStatusUnavailable}</p><Button type="button" onClick={reloadReport}>{copy.retry}</Button></Alert>}
      {reportJob && <section className="report-result" aria-labelledby="report-status-heading">
        <h2 id="report-status-heading">{copy.reportStatus}</h2>
        <p role="status">{reportStatus(reportJob.status, copy)}</p>
        {reportJob.failure_code && <Alert variant="destructive" className="error-message">{reportJob.failure_code}</Alert>}
        {reportJob.status === "failed" && <Button type="button" disabled={reportSubmitting} onClick={() => void retryReport()}>{reportSubmitting ? copy.reportSubmitting : copy.retryReport}</Button>}
        {reportJob.status === "expired" && reportManifest && <Button ref={regenerateReportButtonRef} type="button" disabled={reportSubmitting} onClick={() => void createReport(reportManifest.manifest.source_simulation_id)}>{reportSubmitting ? copy.reportSubmitting : copy.regenerateReport}</Button>}
        {reportJob.status === "completed" && reportManifest && <>
          <p><Button ref={reportDownloadButtonRef} className="text-link" type="button" aria-disabled={reportDownloading} aria-busy={reportDownloading} onClick={() => void downloadReport()} variant="link">{reportDownloading ? copy.reportDownloading : copy.downloadReport}</Button></p>
          {reportDownloadError && <Alert variant="destructive" className="error-message">{copy.reportDownloadFailed}</Alert>}
          <dl className="report-manifest">
            <div><dt>{copy.reportRevision}</dt><dd>{reportManifest.manifest.portfolio_revision}</dd></div>
            <div><dt>{copy.reportAsOf}</dt><dd>{dateLabel(reportManifest.manifest.period.as_of, true)}</dd></div>
            <div><dt>{copy.reportKnowledgeCutoff}</dt><dd>{dateLabel(reportManifest.manifest.period.knowledge_cutoff, true)}</dd></div>
            <div><dt>{copy.reportCalculation}</dt><dd>{reportManifest.manifest.calculation_version}</dd></div>
            <div><dt>{copy.simulationCalculation}</dt><dd>{reportManifest.manifest.source_calculation_version}</dd></div>
            <div><dt>{copy.reportManifestHash}</dt><dd><code>{reportManifest.manifest_sha256}</code></dd></div>
            <div><dt>{copy.reportExpires}</dt><dd>{reportJob.expires_at ? dateLabel(reportJob.expires_at, true) : copy.reportNoExpiry}</dd></div>
          </dl>
          <h3>{copy.reportSources}</h3>
          <ul>{reportManifest.manifest.sources.prices.map((source) => <li key={source.id}>{source.source} v{source.version} · {source.id}</li>)}</ul>
          {reportManifest.manifest.sources.fx_observation_ids.map((id) => <p className="supporting-copy" key={id}>{copy.reportFxSource}: {id}</p>)}
          <h3>{copy.reportAssumptions}</h3>
          <ul>{reportManifest.manifest.assumptions.map((assumption) => <li key={assumption}>{assumption}</li>)}</ul>
          <h3>{copy.reportDataGaps}</h3>
          {reportManifest.manifest.data_gaps.length > 0
            ? <ul>{reportManifest.manifest.data_gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
            : <p>{copy.noReportDataGaps}</p>}
        </>}
      </section>}
    </Card>
  );
}
