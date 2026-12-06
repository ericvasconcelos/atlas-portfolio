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

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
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
  const [dashboard, setDashboard] = useState<(PositionView & { portfolio: Portfolio }) | null>(null);
  const [entries, setEntries] = useState<LedgerItem[]>([]);
  const [reconciliations, setReconciliations] = useState<Reconciliation[]>([]);
  const [entryPending, setEntryPending] = useState(false);
  const [preview, setPreview] = useState<ImportBatch | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function selectPortfolio(portfolioId: string) {
    activePortfolioRequest.current += 1;
    selectedPortfolioId.current = portfolioId;
    setSelectedId(portfolioId);
    setDashboard(null);
    setEntries([]);
    setReconciliations([]);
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
    selectedPortfolioId.current = initialPortfolioId;
    setSelectedId((current) => current || initialPortfolioId);
  }, []);

  const refreshSelected = useCallback(async (portfolioId: string) => {
    if (!portfolioId || selectedPortfolioId.current !== portfolioId) return;
    const requestId = ++activePortfolioRequest.current;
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
    } catch (reason) {
      if (requestId === activePortfolioRequest.current && selectedPortfolioId.current === portfolioId) {
        setError(localizedError(reason, copy));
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
    if (session?.authenticated && selectedId) void refreshSelected(selectedId);
  }, [session?.authenticated, selectedId, refreshSelected]);

  useEffect(() => {
    if (!preview || !selectedId || !["queued", "processing"].includes(preview.status)) return;
    const timer = window.setInterval(() => {
      api<ImportBatch>(`portfolios/${selectedId}/imports/${preview.id}`)
        .then((next) => {
          setPreview(next);
          if (!["queued", "processing"].includes(next.status)) void refreshSelected(selectedId);
        })
        .catch((reason) => setError(localizedError(reason, copy)));
    }, 1500);
    return () => window.clearInterval(timer);
  }, [copy, preview, refreshSelected, selectedId]);

  async function runAction(action: () => Promise<void>) {
    setError("");
    setNotice("");
    try {
      await action();
    } catch (reason) {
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
      const kind = String(data.get("kind"));
      const body: Record<string, string> = { kind, currency: dashboard.currency, fees: String(data.get("fees") || "0") };
      if (kind === "deposit" || kind === "fee") {
        body.amount = String(data.get("amount"));
      } else {
        body.instrument = String(data.get("instrument"));
        body.quantity = String(data.get("quantity"));
        body.unit_price = String(data.get("unit_price"));
      }
      const idempotencyKey = key();
      await runAction(async () => {
        await api(`portfolios/${portfolioId}/entries`, { method: "POST", csrf, idempotencyKey, body });
        form.reset();
        setNotice(copy.success);
        await Promise.all([refreshSelected(portfolioId), refreshPortfolios()]);
      });
    } finally {
      entrySubmissionInFlight.current = false;
      setEntryPending(false);
    }
  }

  async function createPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId) return;
    const data = new FormData(event.currentTarget);
    await runAction(async () => {
      const next = await api<ImportBatch>(`portfolios/${selectedId}/imports`, { method: "POST", csrf, body: data });
      setPreview(next);
      setNotice(copy.success);
    });
  }

  async function confirmPreview() {
    if (!preview || !selectedId) return;
    await runAction(async () => {
      const result = await api<{ id: string; status: string }>(`portfolios/${selectedId}/imports/${preview.id}/confirm`, {
        method: "POST",
        csrf,
        body: {
          file_hash: preview.file_hash,
          mapping_version: preview.mapping_version,
          mapping_hash: preview.mapping_hash,
          base_version: preview.base_version,
        },
      });
      setPreview({ ...preview, status: result.status as ImportBatch["status"] });
      setNotice(copy.success);
    });
  }

  async function resumePreview() {
    if (!preview || !selectedId) return;
    await runAction(async () => {
      await api(`portfolios/${selectedId}/imports/${preview.id}/resume`, { method: "POST", csrf });
      setPreview({ ...preview, status: "queued" });
    });
  }

  async function createReconciliation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !dashboard || dashboard.portfolio_id !== selectedId) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    await runAction(async () => {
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
    });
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
        <h2 id="signin-heading">{copy.notSignedIn}</h2>
        <a className="button-link" href="http://localhost:8000/auth/login">{copy.signIn}</a>
        <p className="demo-accounts">{copy.demoAccounts}</p>
        {error && <p role="alert" className="error-message">{localizedError(new Error(error), copy)}</p>}
      </section>
    );
  }

  const currency = dashboard?.currency ?? portfolios.find((item) => item.id === selectedId)?.base_currency ?? "BRL";
  const needsEntryDetails = false;

  return (
    <section className="workspace" aria-label="Portfolio workspace">
      <div className="workspace-bar">
        <p>{copy.signedInAs} <strong>{session.user?.display_name ?? session.user?.email}</strong></p>
        <button type="button" className="quiet-button" onClick={signOut}>{copy.signOut}</button>
      </div>

      {error && <p role="alert" className="error-message">{error}</p>}
      {notice && <p role="status" className="success-message">{notice}</p>}

      <div className="workspace-grid">
        <article className="panel portfolio-panel">
          <p className="eyebrow">Workspace</p>
          <h2>{copy.createPortfolio}</h2>
          <form className="stack-form" onSubmit={createPortfolio}>
            <label htmlFor="portfolio-name">{copy.portfolioName}</label>
            <input id="portfolio-name" name="name" required minLength={2} maxLength={80} />
            <label htmlFor="portfolio-currency">{copy.currency}</label>
            <select id="portfolio-currency" name="base_currency" defaultValue="BRL">
              <option value="BRL">BRL — Brazilian real</option>
              <option value="USD">USD — US dollar</option>
            </select>
            <button type="submit">{copy.createPortfolio}</button>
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
            <h2>{copy.recordEntry}</h2>
            <p className="supporting-copy">{copy.depositHelp} {copy.tradeHelp}</p>
            <form className="stack-form" onSubmit={createEntry}>
              <label htmlFor="entry-kind">{copy.entryType}</label>
              <select id="entry-kind" name="kind" defaultValue="deposit">
                <option value="deposit">{copy.deposit}</option>
                <option value="purchase">{copy.purchase}</option>
                <option value="sale">{copy.sale}</option>
                <option value="fee">{copy.fee}</option>
              </select>
              <label htmlFor="entry-amount">{copy.amount}</label>
              <input id="entry-amount" name="amount" inputMode="decimal" placeholder="200.00" />
              <label htmlFor="entry-instrument">{copy.instrument}</label>
              <select id="entry-instrument" name="instrument" defaultValue={assets[0]?.symbol ?? ""}>
                {assets.map((asset) => <option key={asset.symbol} value={asset.symbol}>{asset.symbol} · {asset.name}</option>)}
              </select>
              <div className="form-two-column">
                <div><label htmlFor="entry-quantity">{copy.quantity}</label><input id="entry-quantity" name="quantity" inputMode="decimal" placeholder="10" /></div>
                <div><label htmlFor="entry-price">{copy.unitPrice}</label><input id="entry-price" name="unit_price" inputMode="decimal" placeholder="10.00" /></div>
              </div>
              <label htmlFor="entry-fees">{copy.fees}</label>
              <input id="entry-fees" name="fees" inputMode="decimal" defaultValue="0" />
              <button type="submit" disabled={entryPending || dashboard?.portfolio_id !== selectedId}>{copy.save}</button>
            </form>
          </article>

          <article className="panel metrics-panel">
            <p className="eyebrow">Current valuation</p>
            <h2>{dashboard?.portfolio.name ?? copy.loading}</h2>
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
            <h2>{copy.uploadCsv}</h2>
            <p className="supporting-copy">{copy.importHelp}</p>
            <form className="stack-form" onSubmit={createPreview}>
              <label htmlFor="csv-file">{copy.csvFile}</label>
              <input id="csv-file" name="file" type="file" accept=".csv,text/csv" required />
              <input type="hidden" name="mapping_version" value="canonical-csv-v1" />
              <button type="submit">{copy.preview}</button>
            </form>
            {preview && <div className="import-review">
              <p><strong>{copy.importStatus}:</strong> {preview.status} · {preview.row_count} rows · v{preview.base_version}</p>
              <ul>{preview.rows.map((row) => <li key={row.id ?? row.source_line}>
                {copy.row} {row.source_line}: {row.external_id ?? "—"} — {row.status}
                {row.errors?.length ? <span className="error-message"> · {row.errors.join(", ")}</span> : null}
              </li>)}</ul>
              {preview.status === "preview" && <button type="button" onClick={confirmPreview}>{copy.confirm}</button>}
              {preview.status === "queued" && <button type="button" onClick={resumePreview}>{copy.resume}</button>}
            </div>}
          </article>

          <article className="panel reconciliation-panel">
            <p className="eyebrow">Cash control</p>
            <h2>{copy.reconcile}</h2>
            <form className="stack-form" onSubmit={createReconciliation}>
              <label htmlFor="statement-balance">{copy.statementBalance}</label>
              <input id="statement-balance" name="statement_balance" inputMode="decimal" required placeholder="145.00" />
              <label htmlFor="reconciliation-tolerance">{copy.tolerance}</label>
              <input id="reconciliation-tolerance" name="tolerance" inputMode="decimal" defaultValue="0.01" />
              <button type="submit">{copy.recordReconciliation}</button>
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
