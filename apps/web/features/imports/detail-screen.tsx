"use client";
import styles from "./feature.module.css";
import { Alert } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Table } from "@/shared/ui/table";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ApiError, localizedError } from "../../shared/api/client";
import { portfolioPath } from "../../shared/routes/portfolios";
import { SkeletonTable } from "../../shared/ui/skeleton-compositions";
import { useActivePortfolio } from "../../workspace/active-portfolio";
import { confirmImport, readImport, resumeImport, type ImportBatch } from "./api";
import { importEntryKind, importStatus } from "./labels";
import { useImportWorkflow } from "./workflow";

function isProcessing(status: ImportBatch["status"] | undefined) {
  return status === "queued" || status === "processing";
}

export function ImportDetailScreen({ portfolioId, batchId }: { portfolioId: string; batchId: string }) {
  return <ImportDetail key={batchId} portfolioId={portfolioId} batchId={batchId} />;
}

function ImportDetail({ portfolioId, batchId }: { portfolioId: string; batchId: string }) {
  const { portfolio, csrf, copy, moneyLabel, dateLabel, expireSession, requestScope, refreshPortfolio, setError, setNotice } = useActivePortfolio();
  const { seededBatch, setSeededBatch } = useImportWorkflow();
  const [preview, setPreview] = useState(() => seededBatch?.id === batchId && seededBatch.portfolio_id === portfolioId ? seededBatch : null);
  const [detailLoading, setDetailLoading] = useState(!preview);
  const [detailError, setDetailError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [actionPending, setActionPending] = useState(false);
  const actionInFlight = useRef(false);
  const mutation = useRef(0);
  const currency = portfolio.base_currency;
  const processing = isProcessing(preview?.status);

  useEffect(() => {
    if (seededBatch?.id === batchId) setSeededBatch(null);
  }, [batchId, seededBatch?.id, setSeededBatch]);

  useEffect(() => {
    if (preview?.id === batchId) return;

    const scope = requestScope();
    let active = true;
    setDetailLoading(true);
    setDetailError("");
    readImport(portfolioId, batchId)
      .then((batch) => {
        if (!active || !scope.isCurrent()) return;
        if (batch.id === batchId && batch.portfolio_id === portfolioId) setPreview(batch);
        else setDetailError(copy.resourceUnavailable);
        setDetailLoading(false);
      })
      .catch((reason) => {
        if (!active || !scope.isCurrent()) return;
        if (reason instanceof ApiError && reason.status === 401) expireSession();
        else setDetailError(localizedError(reason, copy));
        setDetailLoading(false);
      });
    return () => { active = false; };
  }, [batchId, copy, expireSession, portfolioId, preview?.id, reloadKey, requestScope]);

  useEffect(() => {
    if (!processing) return;

    const scope = requestScope();
    let active = true;
    let timer: number;
    async function poll() {
      if (!active || !scope.isCurrent()) return;
      const generation = mutation.current;
      try {
        const batch = await readImport(portfolioId, batchId);
        if (!active || !scope.isCurrent()) return;
        if (mutation.current !== generation) {
          timer = window.setTimeout(poll, 1500);
          return;
        }
        if (batch.id !== batchId || batch.portfolio_id !== portfolioId) {
          setError(copy.resourceUnavailable);
          return;
        }
        setPreview(batch);
        if (!isProcessing(batch.status)) {
          void refreshPortfolio(portfolioId);
          return;
        }
      } catch (reason) {
        if (!active || !scope.isCurrent()) return;
        if (reason instanceof ApiError && reason.status === 401) {
          expireSession();
          return;
        }
        setError(localizedError(reason, copy));
      }
      timer = window.setTimeout(poll, 1500);
    }
    timer = window.setTimeout(poll, 1500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [batchId, copy, expireSession, portfolioId, processing, refreshPortfolio, requestScope, setError]);

  async function updateBatch(action: "confirm" | "resume") {
    if (!preview || actionInFlight.current || (action === "confirm" ? !preview.can_confirm : !preview.can_resume)) return;
    const scope = requestScope();
    actionInFlight.current = true;
    mutation.current += 1;
    setActionPending(true);
    setError("");
    setNotice("");
    try {
      const result = action === "confirm"
        ? await confirmImport(portfolioId, preview, csrf)
        : await resumeImport(portfolioId, batchId, csrf);
      if (!scope.isCurrent()) {
        if (scope.isSessionCurrent() && !isProcessing(result.status)) void refreshPortfolio(portfolioId);
        return;
      }
      mutation.current += 1;
      setPreview((current) => current && ({
        ...current,
        status: result.status,
        can_confirm: false,
        can_resume: isProcessing(result.status),
      }));
      setNotice(copy.success);
      if (!isProcessing(result.status)) void refreshPortfolio(portfolioId);
    } catch (reason) {
      if (!scope.isCurrent()) return;
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      setError(localizedError(reason, copy));
    } finally {
      actionInFlight.current = false;
      setActionPending(false);
    }
  }

  return (
    <Card as="article" className={`panel import-panel import-detail-panel ${styles.scope}`}>
      <h1 id="import-heading" tabIndex={-1}>{copy.importDetails}</h1>
      {detailError && <Alert variant="destructive" className="error-message">
        <p>{detailError}</p>
        <Button type="button" onClick={() => setReloadKey((value) => value + 1)}>{copy.retry}</Button>
      </Alert>}
      {detailLoading && !preview && <div className="page-skeleton-inline" aria-hidden="true"><SkeletonTable rows={6} columns={6} /></div>}
      {preview && <>
        <p className="import-state" role="status" aria-live="polite">
          <strong>{copy.importStatus}:</strong> {importStatus(preview.status, copy)} · {preview.row_count} {copy.rows} · {copy.baseRevision} {preview.base_version}
        </p>
        <div className="import-summary" role="group" aria-label={copy.importResults}>
          <span>{copy.acceptedRows}: {preview.rows.filter((row) => row.status === "accepted").length}</span>
          <span>{copy.rejectedRows}: {preview.rows.filter((row) => row.status === "rejected").length}</span>
          <span>{copy.pendingRows}: {preview.rows.filter((row) => row.status === "pending").length}</span>
          <span>{copy.duplicateRows}: {preview.rows.filter((row) => row.errors?.some((message) => /duplicate/i.test(message))).length}</span>
        </div>
        <div className="table-scroll" role="region" aria-label={copy.importRows} tabIndex={0} aria-busy={detailLoading || processing}>
          <Table>
            <caption>{copy.importRows}</caption>
            <thead><tr><th scope="col">{copy.row}</th><th scope="col">{copy.externalId}</th><th scope="col">{copy.entryType}</th><th scope="col">{copy.effectiveDate}</th><th scope="col">{copy.amount}</th><th scope="col">{copy.instrument}</th><th scope="col">{copy.quantity}</th><th scope="col">{copy.unitPrice}</th><th scope="col">{copy.fees}</th><th scope="col">{copy.rowOutcome}</th></tr></thead>
            <tbody>{preview.rows.map((row, index) => {
              const payload = row.payload;
              const rowCurrency = payload?.currency ?? currency;
              return <tr key={row.id ?? row.source_line ?? index}>
                <th scope="row">{row.source_line ?? index + 2}</th>
                <td>{row.external_id ?? "—"}</td>
                <td>{payload?.kind ? importEntryKind(payload.kind, copy) : "—"}</td>
                <td>{payload?.effective_at ? dateLabel(payload.effective_at, true) : "—"}</td>
                <td>{payload?.amount ? moneyLabel(payload.amount, rowCurrency) : "—"}</td>
                <td>{payload?.instrument ?? "—"}</td>
                <td>{payload?.quantity ?? "—"}</td>
                <td>{payload?.unit_price ? moneyLabel(payload.unit_price, rowCurrency, 8) : "—"}</td>
                <td>{payload?.fees ? moneyLabel(payload.fees, rowCurrency) : "—"}</td>
                <td><strong>{importStatus(row.status ?? "pending", copy)}</strong>{row.errors?.length ? <ul className="row-validation-errors">{row.errors.map((message, messageIndex) => <li key={`${message}-${messageIndex}`}>{message}</li>)}</ul> : null}</td>
              </tr>;
            })}</tbody>
          </Table>
        </div>
        <div className="page-actions">
          {preview.can_confirm && <Button type="button" disabled={actionPending} onClick={() => void updateBatch("confirm")}>{copy.confirm}</Button>}
          {preview.can_resume && <Button type="button" disabled={actionPending} onClick={() => void updateBatch("resume")}>{copy.resume}</Button>}
          <Link className="text-link" href={portfolioPath(portfolioId, "imports")}>{copy.uploadAnother}</Link>
        </div>
      </>}
    </Card>
  );
}
