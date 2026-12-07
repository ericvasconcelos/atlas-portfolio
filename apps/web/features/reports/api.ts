import type { components } from "../../../../packages/contracts/src/generated";
import { api, idempotencyKey } from "../../shared/api/client";

export type ReportJob = components["schemas"]["ReportJob"];

function reportsPath(portfolioId: string, reportId?: string) {
  const root = `portfolios/${encodeURIComponent(portfolioId)}/reports`;
  return reportId ? `${root}/${encodeURIComponent(reportId)}` : root;
}

export function submitReport(portfolioId: string, simulationJobId: string, csrf: string): Promise<ReportJob> {
  const body: components["schemas"]["CreateReport"] = { simulation_job_id: simulationJobId };
  return api(reportsPath(portfolioId), { method: "POST", csrf, idempotencyKey: idempotencyKey(), body });
}

export function readReport(portfolioId: string, reportId: string): Promise<ReportJob> {
  return api(reportsPath(portfolioId, reportId));
}

export function retryReportJob(portfolioId: string, reportId: string, csrf: string): Promise<ReportJob> {
  return api(`${reportsPath(portfolioId, reportId)}/retry`, { method: "POST", csrf });
}

export function fetchReportDownload(portfolioId: string, reportId: string): Promise<Response> {
  return fetch(`/api/v1/${reportsPath(portfolioId, reportId)}/download`, { cache: "no-store" });
}
