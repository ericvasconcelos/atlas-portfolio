import type { components, operations } from "../../../../packages/contracts/src/generated";
import { api } from "../../shared/api/client";

export type ImportBatch = components["schemas"]["ImportBatch"];
export type ImportBatchSummary = components["schemas"]["ImportBatchSummary"];
type ImportHistoryPage = operations["listImportBatches"]["responses"][200]["content"]["application/json"];
type ConfirmResult = operations["confirmImport"]["responses"][202]["content"]["application/json"];
type ResumeResult = operations["resumeImport"]["responses"][202]["content"]["application/json"];

export const historyPageSize = 25;

function importPath(portfolioId: string, batchId?: string) {
  const root = `portfolios/${encodeURIComponent(portfolioId)}/imports`;
  return batchId ? `${root}/${encodeURIComponent(batchId)}` : root;
}

export function readImportHistory(portfolioId: string, offset: number): Promise<ImportHistoryPage> {
  return api(`${importPath(portfolioId)}?limit=${historyPageSize}&offset=${offset}`);
}

export function readImport(portfolioId: string, batchId: string): Promise<ImportBatch> {
  return api(importPath(portfolioId, batchId));
}

export function previewImport(portfolioId: string, csrf: string, body: FormData): Promise<ImportBatch> {
  return api(importPath(portfolioId), { method: "POST", csrf, body });
}

export function confirmImport(portfolioId: string, batch: ImportBatch, csrf: string): Promise<ConfirmResult> {
  const body: components["schemas"]["ConfirmImport"] = {
    file_hash: batch.file_hash,
    mapping_version: batch.mapping_version,
    mapping_hash: batch.mapping_hash,
    base_version: batch.base_version,
  };
  return api(`${importPath(portfolioId, batch.id)}/confirm`, { method: "POST", csrf, body });
}

export function resumeImport(portfolioId: string, batchId: string, csrf: string): Promise<ResumeResult> {
  return api(`${importPath(portfolioId, batchId)}/resume`, { method: "POST", csrf });
}
