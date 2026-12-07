"use client";

import type { components } from "../../../packages/contracts/src/generated";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { Messages } from "./i18n/config";

type Copy = Messages["app"];
type Session = components["schemas"]["Session"];
type Portfolio = components["schemas"]["Portfolio"];
type PositionView = components["schemas"]["Positions"];
type ImportBatch = components["schemas"]["ImportBatch"];
type Reconciliation = components["schemas"]["Reconciliation"];
type Asset = { symbol: string; name: string; currency: string; quantity_precision: number };
type LedgerItem = components["schemas"]["LedgerEntry"];
type EntryKind = "deposit" | "purchase" | "sale" | "fee";
type EntryField = "amount" | "instrument" | "quantity" | "unit_price" | "fees";
type ReconciliationField = "statement_balance" | "tolerance";

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const entryFieldIds: Record<EntryField, string> = {
  amount: "entry-amount",
  instrument: "entry-instrument",
  quantity: "entry-quantity",
  unit_price: "entry-price",
  fees: "entry-fees",
};

function entryErrorFields(error: unknown): EntryField[] {
  if (!(error instanceof ApiError)) return [];
  const message = error.message.toLowerCase();
  if (message.includes("trades require a positive quantity")) return ["instrument", "quantity", "unit_price"];

  const fields = new Set<EntryField>();
  if (message.includes("amount")) fields.add("amount");
  if (message.includes("instrument")) fields.add("instrument");
  if (message.includes("quantity")) fields.add("quantity");
  if (message.includes("unit_price") || message.includes("price")) fields.add("unit_price");
  if (message.includes("fee")) fields.add("fees");
  return [...fields];
}

function reconciliationErrorFields(error: unknown): ReconciliationField[] {
  if (!(error instanceof ApiError)) return [];
  const message = error.message.toLowerCase();
  if (message.includes("balance and tolerance")) return ["statement_balance", "tolerance"];
  if (message.includes("statement_balance") || message.includes("balance")) return ["statement_balance"];
  if (message.includes("tolerance")) return ["tolerance"];
  return [];
}

async function api<T>(path: string, options: { method?: string; body?: unknown; idempotencyKey?: string; csrf?: string } = {}): Promise<T> {
  const headers = new Headers();
  if (options.csrf) headers.set("x-csrf-token", options.csrf);
  if (options.idempotencyKey) headers.set("idempotency-key", options.idempotencyKey);
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.body);
  }
  const response = await fetch(`/api/v1/${path}`, { method: options.method ?? "GET", headers, body, cache: "no-store" });
  const raw = await response.text();
  let value: unknown = {};
  try {
    value = raw ? JSON.parse(raw) : {};
  } catch {
    value = {};
  }
  if (!response.ok) {
    const detail = typeof value === "object" && value && "detail" in value && typeof value.detail === "string" ? value.detail : "";
    throw new ApiError(response.status, detail);
  }
  return value as T;
}

function key() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

function localizedError(error: unknown, copy: Copy) {
  if (error instanceof ApiError && /portfolio changed|preview identity/i.test(error.message)) return copy.stalePreview;
  if (error instanceof ApiError && error.status === 409) return copy.conflict;
  return error instanceof ApiError && error.message ? error.message : copy.unknownError;
}

function moneyLabel(value: string | null | undefined, currency: string) {
  if (value === null || value === undefined) return "—";
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(number);
}

export default function PortfolioApp({ copy }: { copy: Copy }) {
  const [session, setSession] = useState<Session | null>(null);
  const [csrf, setCsrf] = useState("");
  const [portfolios, setPortfolios] = useState<Portfolio[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const selectedPortfolioId = useRef("");
  const activePortfolioRequest = useRef(0);
  const entrySubmissionInFlight = useRef(false);
  const focusSignInAfterSignOut = useRef(false);
  const signInHeadingRef = useRef<HTMLHeadingElement>(null);
  const [dashboard, setDashboard] = useState<(PositionView & { portfolio: Portfolio }) | null>(null);
  const [entries, setEntries] = useState<LedgerItem[]>([]);
  const [reconciliations, setReconciliations] = useState<Reconciliation[]>([]);
  const [entryPending, setEntryPending] = useState(false);
  const [entryKind, setEntryKind] = useState<EntryKind>("deposit");
  const [entryFieldErrors, setEntryFieldErrors] = useState<Partial<Record<EntryField, string>>>({});
  const [reconciliationFieldErrors, setReconciliationFieldErrors] = useState<Partial<Record<ReconciliationField, string>>>({});
  const [csvFileError, setCsvFileError] = useState("");
  const [selectedLoading, setSelectedLoading] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState("");
  const [preview, setPreview] = useState<ImportBatch | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function selectPortfolio(portfolioId: string) {
    if (selectedPortfolioId.current === portfolioId) return;
    activePortfolioRequest.current += 1;
    selectedPortfolioId.current = portfolioId;
    setSelectedId(portfolioId);
    setDashboard(null);
    setEntries([]);
    setReconciliations([]);
    setEntryKind("deposit");
    setEntryFieldErrors({});
    setReconciliationFieldErrors({});
    setCsvFileError("");
    setSelectedLoading(Boolean(portfolioId && session?.authenticated));
    setSelectedStatus(portfolioId ? copy.loading : "");
    setPreview((current) => current?.portfolio_id === portfolioId ? current : null);
  }

  const refreshPortfolios = useCallback(async () => {
    const [portfolioResult, assetResult] = await Promise.all([
      api<{ items: Portfolio[] }>("portfolios"),
      api<{ items: Asset[] }>("assets"),
    ]);
    setPortfolios(portfolioResult.items);
    setAssets(assetResult.items);
    const initialPortfolioId = selectedPortfolioId.current || portfolioResult.items[0]?.id || "";
    if (!selectedPortfolioId.current && initialPortfolioId) {
      setSelectedLoading(true);
    }
    selectedPortfolioId.current = initialPortfolioId;
    setSelectedId((current) => current || initialPortfolioId);
  }, [copy]);

  const refreshSelected = useCallback(async (portfolioId: string, announce = false) => {
    if (!portfolioId || selectedPortfolioId.current !== portfolioId) return;
    const requestId = ++activePortfolioRequest.current;
    setSelectedLoading(true);
    if (announce) setSelectedStatus(copy.loading);
    try {
      const [nextDashboard, entryResult, reconciliationResult] = await Promise.all([
        api<PositionView & { portfolio: Portfolio }>(`portfolios/${portfolioId}/dashboard`),
        api<{ items: LedgerItem[] }>(`portfolios/${portfolioId}/entries`),
        api<{ items: Reconciliation[] }>(`portfolios/${portfolioId}/reconciliations`),
      ]);
      if (requestId !== activePortfolioRequest.current || selectedPortfolioId.current !== portfolioId) return;
      setDashboard(nextDashboard);
      setEntries(entryResult.items);
      setReconciliations(reconciliationResult.items);
      setPreview((current) => current?.portfolio_id === portfolioId ? current : null);
      if (announce) setSelectedStatus(`${copy.portfolioLoaded}: ${nextDashboard.portfolio.name}`);
    } catch (reason) {
      if (requestId === activePortfolioRequest.current && selectedPortfolioId.current === portfolioId) {
        setError(localizedError(reason, copy));
        setSelectedStatus("");
      }
    } finally {
      if (requestId === activePortfolioRequest.current && selectedPortfolioId.current === portfolioId) {
        setSelectedLoading(false);
      }
    }
  }, [copy]);

  useEffect(() => {
    let active = true;
    api<Session>("auth/session")
      .then((result) => {
        if (!active) return;
        setSession(result);
        setCsrf(result.csrf_token);
        if (result.authenticated) return refreshPortfolios();
      })
      .catch((reason) => active && setError(localizedError(reason, copy)))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [copy, refreshPortfolios]);

  useEffect(() => {
    if (session?.authenticated && selectedId) void refreshSelected(selectedId, true);
  }, [session?.authenticated, selectedId, refreshSelected]);

  useEffect(() => {
    if (!session?.authenticated && focusSignInAfterSignOut.current) {
      signInHeadingRef.current?.focus();
      focusSignInAfterSignOut.current = false;
    }
  }, [session?.authenticated]);

  useEffect(() => {
    if (!preview || !selectedId || !["queued", "processing"].includes(preview.status)) return;
    let active = true;
    const timer = window.setInterval(() => {
      api<ImportBatch>(`portfolios/${selectedId}/imports/${preview.id}`)
        .then((next) => {
          if (!active || selectedPortfolioId.current !== selectedId) return;
          setPreview(next);
          if (!["queued", "processing"].includes(next.status)) void refreshSelected(selectedId);
        })
        .catch((reason) => {
          if (active && selectedPortfolioId.current === selectedId) setError(localizedError(reason, copy));
        });
    }, 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [copy, preview, refreshSelected, selectedId]);

  async function runAction(action: () => Promise<void>, isCurrent: () => boolean = () => true) {
    setError("");
    setNotice("");
    try {
      await action();
    } catch (reason) {
      if (!isCurrent()) return;
      setError(localizedError(reason, copy));
    }
  }

  async function createPortfolio(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await runAction(async () => {
      const portfolio = await api<Portfolio>("portfolios", {
        method: "POST",
        csrf,
        body: { name: String(data.get("name")), base_currency: String(data.get("base_currency")) },
      });
      setPortfolios((current) => [...current, portfolio]);
      selectPortfolio(portfolio.id);
      form.reset();
      setNotice(copy.success);
    });
  }

  async function createEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !dashboard || dashboard.portfolio_id !== selectedId || entrySubmissionInFlight.current) return;
    entrySubmissionInFlight.current = true;
    setEntryPending(true);
    try {
      const portfolioId = selectedId;
      const form = event.currentTarget;
      const data = new FormData(form);
      const kind = String(data.get("kind")) as EntryKind;
      const body: Record<string, string> = { kind, currency: dashboard.currency, fees: String(data.get("fees") || "0") };
      if (kind === "deposit" || kind === "fee") {
        body.amount = String(data.get("amount"));
      } else {
        body.instrument = String(data.get("instrument"));
        body.quantity = String(data.get("quantity"));
        body.unit_price = String(data.get("unit_price"));
      }
      const idempotencyKey = key();
      setError("");
      setNotice("");
      setEntryFieldErrors({});
      await api(`portfolios/${portfolioId}/entries`, { method: "POST", csrf, idempotencyKey, body });
      form.reset();
      setEntryKind("deposit");
      setNotice(copy.success);
      await Promise.all([refreshSelected(portfolioId), refreshPortfolios()]);
    } catch (reason) {
      setError(localizedError(reason, copy));
      const fields = entryErrorFields(reason);
      const nextErrors = Object.fromEntries(fields.map((field) => [field, copy.fieldError])) as Partial<Record<EntryField, string>>;
      setEntryFieldErrors(nextErrors);
      const focusOrder: EntryField[] = entryKind === "deposit" || entryKind === "fee"
        ? ["amount", "fees"]
        : ["instrument", "quantity", "unit_price", "fees"];
      const firstInvalidField = focusOrder.find((field) => nextErrors[field]);
      if (firstInvalidField) {
        window.requestAnimationFrame(() => document.getElementById(entryFieldIds[firstInvalidField])?.focus());
      }
    } finally {
      entrySubmissionInFlight.current = false;
      setEntryPending(false);
    }
  }

  async function createPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const portfolioId = selectedPortfolioId.current;
    if (!portfolioId) return;
    const data = new FormData(event.currentTarget);
    setCsvFileError("");
    setError("");
    setNotice("");
    try {
      const next = await api<ImportBatch>(`portfolios/${portfolioId}/imports`, { method: "POST", csrf, body: data });
      if (selectedPortfolioId.current !== portfolioId) return;
      setPreview(next);
    } catch (reason) {
      if (selectedPortfolioId.current !== portfolioId) return;
      setError(localizedError(reason, copy));
      if (reason instanceof ApiError && [413, 415, 422].includes(reason.status)) {
        setCsvFileError(copy.fileError);
        window.requestAnimationFrame(() => document.getElementById("csv-file")?.focus());
      }
    }
  }

  async function confirmPreview() {
    const importPreview = preview;
    const portfolioId = selectedPortfolioId.current;
    if (!importPreview || !portfolioId || importPreview.portfolio_id !== portfolioId) return;
    await runAction(async () => {
      const result = await api<{ id: string; status: string }>(`portfolios/${portfolioId}/imports/${importPreview.id}/confirm`, {
        method: "POST",
        csrf,
        body: {
          file_hash: importPreview.file_hash,
          mapping_version: importPreview.mapping_version,
          mapping_hash: importPreview.mapping_hash,
          base_version: importPreview.base_version,
        },
      });
      if (selectedPortfolioId.current !== portfolioId) return;
      setPreview((current) => current?.id === importPreview.id && current.portfolio_id === portfolioId
        ? { ...current, status: result.status as ImportBatch["status"] }
        : current);
      setNotice(copy.success);
    }, () => selectedPortfolioId.current === portfolioId);
  }

  async function resumePreview() {
    const importPreview = preview;
    const portfolioId = selectedPortfolioId.current;
    if (!importPreview || !portfolioId || importPreview.portfolio_id !== portfolioId) return;
    await runAction(async () => {
      await api(`portfolios/${portfolioId}/imports/${importPreview.id}/resume`, { method: "POST", csrf });
      if (selectedPortfolioId.current !== portfolioId) return;
      setPreview((current) => current?.id === importPreview.id && current.portfolio_id === portfolioId
        ? { ...current, status: "queued" }
        : current);
      setNotice(copy.success);
    }, () => selectedPortfolioId.current === portfolioId);
  }

  async function createReconciliation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !dashboard || dashboard.portfolio_id !== selectedId) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setReconciliationFieldErrors({});
    setError("");
    setNotice("");
    try {
      await api(`portfolios/${selectedId}/reconciliations`, {
        method: "POST",
        csrf,
        body: {
          statement_balance: String(data.get("statement_balance")),
          tolerance: String(data.get("tolerance") || "0.01"),
          currency: dashboard.currency,
        },
      });
      form.reset();
      setNotice(copy.success);
      await refreshSelected(selectedId);
    } catch (reason) {
      setError(localizedError(reason, copy));
      const fields = reconciliationErrorFields(reason);
      const nextErrors = Object.fromEntries(fields.map((field) => [field, copy.fieldError])) as Partial<Record<ReconciliationField, string>>;
      setReconciliationFieldErrors(nextErrors);
      const firstField = fields[0];
      if (firstField) {
        const id = firstField === "statement_balance" ? "statement-balance" : "reconciliation-tolerance";
        window.requestAnimationFrame(() => document.getElementById(id)?.focus());
      }
    }
  }

  async function applyFee(record: Reconciliation) {
    const difference = Number(record.difference);
    if (difference <= 0) return;
    await runAction(async () => {
      await api(`portfolios/${selectedId}/reconciliations/${record.id}/adjustments`, {
        method: "POST",
        csrf,
        idempotencyKey: key(),
        body: { amount: record.difference },
      });
      setNotice(copy.success);
      await refreshSelected(selectedId);
    });
  }

  async function signOut() {
    setError("");
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", headers: { "x-csrf-token": csrf } });
      if (!response.ok) throw new Error("logout failed");
      focusSignInAfterSignOut.current = true;
      setSession({ authenticated: false, csrf_token: "" });
      setPortfolios([]);
      selectPortfolio("");
      setPreview(null);
      setCsrf("");
    } catch {
      setError(copy.unknownError);
    }
  }

  if (loading) return <p className="loading" role="status">{copy.loading}</p>;
  if (!session?.authenticated) {
    return (
      <section className="signin-card" aria-labelledby="signin-heading">
        <p className="eyebrow">Atlas demo</p>
        <h2 ref={signInHeadingRef} id="signin-heading" tabIndex={-1}>{copy.notSignedIn}</h2>
        <a className="button-link" href="http://localhost:8000/auth/login">{copy.signIn}</a>
        <p className="demo-accounts">{copy.demoAccounts}</p>
        {error && <p role="alert" className="error-message">{localizedError(new Error(error), copy)}</p>}
      </section>
    );
  }

  const currency = dashboard?.currency ?? portfolios.find((item) => item.id === selectedId)?.base_currency ?? "BRL";
  const importErrorCount = preview?.rows.filter((row) => Boolean(row.errors?.length)).length ?? 0;

  return (
    <section className="workspace" aria-label="Portfolio workspace">
      <div className="workspace-bar">
        <p>{copy.signedInAs} <strong>{session.user?.display_name ?? session.user?.email}</strong></p>
        <button type="button" className="quiet-button" onClick={signOut}>{copy.signOut}</button>
      </div>

      {error && <p role="alert" className="error-message">{error}</p>}
      {notice && <p role="status" className="success-message">{notice}</p>}

      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{selectedStatus}</p>
      <div className="workspace-grid" aria-busy={selectedLoading}>
        <article className="panel portfolio-panel">
          <p className="eyebrow">Workspace</p>
          <h2 id="portfolio-heading">{copy.createPortfolio}</h2>
          <form className="stack-form" aria-labelledby="portfolio-heading" onSubmit={createPortfolio}>
            <label htmlFor="portfolio-name">{copy.portfolioName}</label>
            <input id="portfolio-name" name="name" required minLength={2} maxLength={80} />
            <label htmlFor="portfolio-currency">{copy.currency}</label>
            <select id="portfolio-currency" name="base_currency" defaultValue="BRL">
              <option value="BRL">BRL — Brazilian real</option>
              <option value="USD">USD — US dollar</option>
            </select>
            <button type="submit" disabled={selectedLoading}>{copy.createPortfolio}</button>
          </form>
          {portfolios.length > 0 && <div className="portfolio-picker">
            <label htmlFor="portfolio-select">{copy.choosePortfolio}</label>
            <select id="portfolio-select" value={selectedId} onChange={(event) => selectPortfolio(event.target.value)}>
              {portfolios.map((portfolio) => <option key={portfolio.id} value={portfolio.id}>{portfolio.name}</option>)}
            </select>
          </div>}
        </article>

        {!selectedId && <article className="panel empty-panel"><h2>{copy.noPortfolio}</h2></article>}

        {selectedId && <>
          <article className="panel entry-panel">
            <p className="eyebrow">Ledger</p>
            <h2 id="entry-heading">{copy.recordEntry}</h2>
            <p id="entry-kind-help" className="supporting-copy">{copy.depositHelp} {copy.tradeHelp}</p>
            <form className="stack-form" aria-labelledby="entry-heading" onSubmit={createEntry}>
              <label htmlFor="entry-kind">{copy.entryType}</label>
              <select id="entry-kind" name="kind" value={entryKind} aria-describedby="entry-kind-help" onChange={(event) => {
                setEntryKind(event.target.value as EntryKind);
                setEntryFieldErrors({});
                setError("");
              }}>
                <option value="deposit">{copy.deposit}</option>
                <option value="purchase">{copy.purchase}</option>
                <option value="sale">{copy.sale}</option>
                <option value="fee">{copy.fee}</option>
              </select>
              {(entryKind === "deposit" || entryKind === "fee") && <>
                <label htmlFor="entry-amount">{copy.amount}</label>
                <input id="entry-amount" name="amount" type="number" min="0" step="any" inputMode="decimal" placeholder="200.00" required aria-invalid={entryFieldErrors.amount ? true : undefined} aria-describedby={entryFieldErrors.amount ? "entry-amount-error" : undefined} onChange={() => {
                  setEntryFieldErrors((current) => ({ ...current, amount: undefined }));
                  setError("");
                }} />
                {entryFieldErrors.amount && <span id="entry-amount-error" className="field-error">{entryFieldErrors.amount}</span>}
              </>}
              {(entryKind === "purchase" || entryKind === "sale") && <>
                <label htmlFor="entry-instrument">{copy.instrument}</label>
                <select id="entry-instrument" name="instrument" defaultValue={assets[0]?.symbol ?? ""} required aria-invalid={entryFieldErrors.instrument ? true : undefined} aria-describedby={entryFieldErrors.instrument ? "entry-instrument-error" : assets.length === 0 ? "entry-instrument-help" : undefined} onChange={() => {
                  setEntryFieldErrors((current) => ({ ...current, instrument: undefined }));
                  setError("");
                }}>
                  {assets.length === 0 && <option value="" disabled>{copy.noAssetsAvailable}</option>}
                  {assets.map((asset) => <option key={asset.symbol} value={asset.symbol}>{asset.symbol} · {asset.name}</option>)}
                </select>
                {assets.length === 0 && <span id="entry-instrument-help" className="field-help">{copy.noAssetsAvailable}</span>}
                {entryFieldErrors.instrument && <span id="entry-instrument-error" className="field-error">{entryFieldErrors.instrument}</span>}
                <div className="form-two-column">
                  <div>
                    <label htmlFor="entry-quantity">{copy.quantity}</label>
                    <input id="entry-quantity" name="quantity" type="number" min="0" step="any" inputMode="decimal" placeholder="10" required aria-invalid={entryFieldErrors.quantity ? true : undefined} aria-describedby={entryFieldErrors.quantity ? "entry-quantity-error" : undefined} onChange={() => {
                      setEntryFieldErrors((current) => ({ ...current, quantity: undefined }));
                      setError("");
                    }} />
                    {entryFieldErrors.quantity && <span id="entry-quantity-error" className="field-error">{entryFieldErrors.quantity}</span>}
                  </div>
                  <div>
                    <label htmlFor="entry-price">{copy.unitPrice}</label>
                    <input id="entry-price" name="unit_price" type="number" min="0" step="any" inputMode="decimal" placeholder="10.00" required aria-invalid={entryFieldErrors.unit_price ? true : undefined} aria-describedby={entryFieldErrors.unit_price ? "entry-price-error" : undefined} onChange={() => {
                      setEntryFieldErrors((current) => ({ ...current, unit_price: undefined }));
                      setError("");
                    }} />
                    {entryFieldErrors.unit_price && <span id="entry-price-error" className="field-error">{entryFieldErrors.unit_price}</span>}
                  </div>
                </div>
              </>}
              <label htmlFor="entry-fees">{copy.fees}</label>
              <input id="entry-fees" name="fees" type="number" min="0" step="any" inputMode="decimal" defaultValue="0" aria-invalid={entryFieldErrors.fees ? true : undefined} aria-describedby={entryFieldErrors.fees ? "entry-fees-error" : undefined} onChange={() => {
                setEntryFieldErrors((current) => ({ ...current, fees: undefined }));
                setError("");
              }} />
              {entryFieldErrors.fees && <span id="entry-fees-error" className="field-error">{entryFieldErrors.fees}</span>}
              <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{entryPending ? copy.savingEntry : ""}</p>
              <button type="submit" disabled={entryPending || selectedLoading || dashboard?.portfolio_id !== selectedId}>{entryPending ? copy.savingEntry : copy.save}</button>
            </form>
          </article>

          <article className="panel metrics-panel">
            <p className="eyebrow">Current valuation</p>
            <h2 id="valuation-heading">{dashboard?.portfolio.name ?? portfolios.find((portfolio) => portfolio.id === selectedId)?.name ?? copy.loading}</h2>
            <div className="metric-grid">
              <div><span>{copy.cash}</span><strong>{moneyLabel(dashboard?.cash, currency)}</strong></div>
              <div><span>{copy.portfolioValue}</span><strong>{moneyLabel(dashboard?.portfolio_value, currency)}</strong></div>
            </div>
            {dashboard?.completeness === "incomplete" && <p className="incomplete-message" role="status">{copy.incomplete}</p>}
            {dashboard && <div className="table-scroll" role="region" aria-label={copy.tableCaption} tabIndex={0}>
              <table>
                <caption>{copy.tableCaption}</caption>
                <thead><tr><th scope="col">{copy.instrument}</th><th scope="col">{copy.quantity}</th><th scope="col">{copy.averageCost}</th><th scope="col">{copy.marketValue}</th><th scope="col">{copy.priceSource}</th></tr></thead>
                <tbody>
                  {dashboard.positions.length === 0 && <tr><td colSpan={5}>{copy.noEntries}</td></tr>}
                  {dashboard.positions.map((position) => <tr key={position.instrument}>
                    <th scope="row">{position.instrument}</th>
                    <td>{position.quantity}</td>
                    <td>{moneyLabel(position.average_cost, currency)}</td>
                    <td>{moneyLabel(position.market_value, currency)}</td>
                    <td>{position.price ? `${position.price.source ?? ""} · ${position.price.reference_date ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(position.price.reference_date)) : ""} · v${position.price.version ?? ""}` : "—"}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>}
          </article>

          <article className="panel import-panel">
            <p className="eyebrow">Statements</p>
            <h2 id="import-heading">{copy.uploadCsv}</h2>
            <p className="supporting-copy">{copy.importHelp}</p>
            <form className="stack-form" aria-labelledby="import-heading" onSubmit={createPreview}>
              <label htmlFor="csv-file">{copy.csvFile}</label>
              <input id="csv-file" name="file" type="file" accept=".csv,text/csv" required aria-invalid={csvFileError ? true : undefined} aria-describedby={csvFileError ? "csv-file-error" : undefined} onChange={() => {
                setCsvFileError("");
                setError("");
              }} />
              {csvFileError && <span id="csv-file-error" className="field-error">{csvFileError}</span>}
              <input type="hidden" name="mapping_version" value="canonical-csv-v1" />
              <button type="submit" disabled={selectedLoading}>{copy.preview}</button>
            </form>
            <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{preview ? `${copy.importStatus}: ${preview.status}. ${preview.row_count} rows. ${copy.rowsRequiringReview}: ${importErrorCount}.` : ""}</p>
            {preview && <>
              <div className="import-review" aria-busy={["queued", "processing"].includes(preview.status)}>
              <p><strong>{copy.importStatus}:</strong> {preview.status} · {preview.row_count} rows · v{preview.base_version}</p>
              <ul>{preview.rows.map((row) => <li key={row.id ?? row.source_line}>
                {copy.row} {row.source_line}: {row.external_id ?? "—"} — {row.status}
                {row.errors?.length ? <span className="error-message"> · <strong>{copy.rowsRequiringReview}:</strong> {row.errors.join(", ")}</span> : null}
              </li>)}</ul>
              {preview.status === "preview" && <button type="button" disabled={selectedLoading} onClick={confirmPreview}>{copy.confirm}</button>}
              {preview.status === "queued" && <button type="button" disabled={selectedLoading} onClick={resumePreview}>{copy.resume}</button>}
              </div>
            </>}
          </article>

          <article className="panel reconciliation-panel">
            <p className="eyebrow">Cash control</p>
            <h2 id="reconciliation-heading">{copy.reconcile}</h2>
            <form className="stack-form" aria-labelledby="reconciliation-heading" onSubmit={createReconciliation}>
              <label htmlFor="statement-balance">{copy.statementBalance}</label>
              <input id="statement-balance" name="statement_balance" type="number" min="0" step="any" inputMode="decimal" required placeholder="145.00" aria-invalid={reconciliationFieldErrors.statement_balance ? true : undefined} aria-describedby={reconciliationFieldErrors.statement_balance ? "statement-balance-error" : undefined} onChange={() => {
                setReconciliationFieldErrors((current) => ({ ...current, statement_balance: undefined }));
                setError("");
              }} />
              {reconciliationFieldErrors.statement_balance && <span id="statement-balance-error" className="field-error">{reconciliationFieldErrors.statement_balance}</span>}
              <label htmlFor="reconciliation-tolerance">{copy.tolerance}</label>
              <input id="reconciliation-tolerance" name="tolerance" type="number" min="0" step="any" inputMode="decimal" defaultValue="0.01" aria-invalid={reconciliationFieldErrors.tolerance ? true : undefined} aria-describedby={reconciliationFieldErrors.tolerance ? "reconciliation-tolerance-error" : undefined} onChange={() => {
                setReconciliationFieldErrors((current) => ({ ...current, tolerance: undefined }));
                setError("");
              }} />
              {reconciliationFieldErrors.tolerance && <span id="reconciliation-tolerance-error" className="field-error">{reconciliationFieldErrors.tolerance}</span>}
              <button type="submit" disabled={selectedLoading || dashboard?.portfolio_id !== selectedId}>{copy.recordReconciliation}</button>
            </form>
            {reconciliations.length > 0 && <div className="reconciliation-history">
              <h3>{copy.history}</h3>
              <ul>{[...reconciliations].reverse().map((record) => <li key={record.id}>
                <span>{new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(record.as_of))}</span>
                <strong>{copy.difference}: {moneyLabel(record.difference, record.currency)}</strong>
                {Number(record.difference) > Number(record.tolerance) && !record.adjustment_entry_id && <button type="button" onClick={() => void applyFee(record)}>{copy.applyFee}</button>}
                {record.adjustment_entry_id && <span>{copy.complete}</span>}
              </li>)}</ul>
            </div>}
          </article>

          <article className="panel history-panel">
            <p className="eyebrow">Activity</p>
            <h2>{copy.positions}</h2>
            <ul className="entry-list">{entries.slice(-8).reverse().map((entry) => <li key={entry.id}>
              <span>{entry.kind} {entry.instrument ?? ""}</span>
              <strong>{moneyLabel(entry.cash_delta, entry.currency)}</strong>
            </li>)}</ul>
          </article>
        </>}
      </div>
    </section>
  );
}
