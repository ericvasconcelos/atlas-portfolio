"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, localizedError } from "../../shared/api/client";
import { portfolioPath } from "../../shared/routes/portfolios";
import { SkeletonTable } from "../../shared/ui/skeleton";
import { useActivePortfolio } from "../../workspace/active-portfolio";
import { historyPageSize, previewImport, readImportHistory, type ImportBatchSummary } from "./api";
import { importStatus } from "./labels";
import { useImportWorkflow } from "./workflow";

export function ImportIndexScreen({ portfolioId }: { portfolioId: string }) {
  const router = useRouter();
  const { csrf, copy, dateLabel, expireSession, requestScope, setError, setNotice } = useActivePortfolio();
  const { offset, setOffset, setSeededBatch } = useImportWorkflow();
  const [history, setHistory] = useState<ImportBatchSummary[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState(false);
  const [historyReload, setHistoryReload] = useState(0);
  const [csvFileError, setCsvFileError] = useState("");
  const previewRequest = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const scope = requestScope();
    let active = true;
    setHistoryLoading(true);
    setHistoryError(false);
    readImportHistory(portfolioId, offset)
      .then((result) => {
        if (!active || !scope.isCurrent()) return;
        setHistory(result.items);
        setHistoryTotal(result.total);
      })
      .catch((reason) => {
        if (!active || !scope.isCurrent()) return;
        if (reason instanceof ApiError && reason.status === 401) expireSession();
        setHistoryError(true);
        setError(localizedError(reason, copy));
      })
      .finally(() => {
        if (active && scope.isCurrent()) setHistoryLoading(false);
      });
    return () => { active = false; };
  }, [copy, expireSession, historyReload, offset, portfolioId, requestScope, setError]);

  function updateFile() {
    previewRequest.current += 1;
    setCsvFileError("");
    setError("");
  }

  async function createPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const scope = requestScope();
    const request = ++previewRequest.current;
    const body = new FormData(event.currentTarget);
    const isCurrent = () => scope.isCurrent() && request === previewRequest.current;
    setCsvFileError("");
    setError("");
    setNotice("");
    try {
      const next = await previewImport(portfolioId, csrf, body);
      if (!isCurrent()) return;
      setSeededBatch(next);
      router.push(`${portfolioPath(portfolioId, "imports")}/${encodeURIComponent(next.id)}`);
    } catch (reason) {
      if (!isCurrent()) return;
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      if (reason instanceof ApiError && [413, 415, 422].includes(reason.status)) {
        setCsvFileError(localizedError(reason, copy));
        window.requestAnimationFrame(() => {
          if (isCurrent()) fileInput.current?.focus();
        });
      } else {
        setError(localizedError(reason, copy));
      }
    }
  }

  function retryHistory() {
    setError("");
    setHistoryReload((value) => value + 1);
  }

  return (
    <article className="panel import-panel">
      <p className="eyebrow">{copy.statements}</p>
      <h1 id="import-heading" tabIndex={-1}>{copy.uploadCsv}</h1>
      <p className="supporting-copy">{copy.importHelp}</p>
      <form className="stack-form" aria-labelledby="import-heading" onSubmit={createPreview}>
        <label htmlFor="csv-file">{copy.csvFile}</label>
        <input id="csv-file" name="file" type="file" accept=".csv,text/csv" required aria-invalid={csvFileError ? true : undefined} aria-describedby={csvFileError ? "csv-file-error" : undefined} ref={fileInput} onChange={updateFile} />
        {csvFileError && <span id="csv-file-error" className="field-error">{csvFileError}</span>}
        <input type="hidden" name="mapping_version" value="canonical-csv-v1" />
        <button type="submit">{copy.preview}</button>
      </form>
      <section className="import-history" aria-labelledby="import-history-heading">
        <h2 id="import-history-heading">{copy.importHistory}</h2>
        {historyLoading && <div className="page-skeleton-inline" aria-hidden="true"><SkeletonTable rows={3} columns={4} /></div>}
        {historyError && <button type="button" onClick={retryHistory}>{copy.retry}</button>}
        {!historyLoading && !historyError && history.length === 0 && <p>{copy.noImportHistory}</p>}
        {history.length > 0 && <>
          <ul className="import-history-list">
            {history.map((batch) => <li key={batch.id}>
              <div>
                <strong>{importStatus(batch.status, copy)}</strong>
                <p>{dateLabel(batch.created_at, true)} · {copy.baseRevision} {batch.base_version} · {batch.row_count} {copy.rows}</p>
                <p>{copy.acceptedRows}: {batch.accepted_count} · {copy.rejectedRows}: {batch.rejected_count} · {copy.pendingRows}: {batch.pending_count}</p>
              </div>
              <Link className="text-link" href={`${portfolioPath(portfolioId, "imports")}/${encodeURIComponent(batch.id)}`}>{copy.openImportBatch}</Link>
            </li>)}
          </ul>
          <div className="import-history-pagination" aria-label={copy.importHistoryPagination}>
            <button type="button" disabled={historyLoading || offset === 0} onClick={() => setOffset((offset) => Math.max(0, offset - historyPageSize))}>{copy.previousPage}</button>
            <span>{copy.page} {Math.floor(offset / historyPageSize) + 1} {copy.of} {Math.max(1, Math.ceil(historyTotal / historyPageSize))}</span>
            <button type="button" disabled={historyLoading || offset + historyPageSize >= historyTotal} onClick={() => setOffset((offset) => offset + historyPageSize)}>{copy.nextPage}</button>
          </div>
        </>}
      </section>
    </article>
  );
}
