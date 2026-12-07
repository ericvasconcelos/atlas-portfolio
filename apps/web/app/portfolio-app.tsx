"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { components, operations } from "../../../packages/contracts/src/generated";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { Messages } from "./i18n/config";

type Copy = Messages["app"];
type Introduction = Pick<Messages, "headline" | "intro" | "environment">;
type Session = components["schemas"]["Session"];
type Portfolio = components["schemas"]["Portfolio"];
type PositionView = components["schemas"]["Positions"];
type ImportBatch = components["schemas"]["ImportBatch"];
type ImportBatchSummary = components["schemas"]["ImportBatchSummary"];
type ImportHistoryPage = operations["listImportBatches"]["responses"][200]["content"]["application/json"];
type Reconciliation = components["schemas"]["Reconciliation"];
type AttributionExample = components["schemas"]["SyntheticAttributionExample"];
type SimulationRequest = components["schemas"]["CreateSimulation"];
type SimulationJob = components["schemas"]["SimulationJob"];
type ReportJob = components["schemas"]["ReportJob"];
type CreateReportRequest = components["schemas"]["CreateReport"];
type ScenarioReportManifest = {
  manifest: {
    portfolio_revision: number;
    period: { type: string; as_of: string; knowledge_cutoff: string };
    source_simulation_id: string;
    calculation_version: string;
    source_calculation_version: string;
    sources: { prices: Array<{ id: string; source: string; version: number }>; fx_observation_ids: string[] };
    assumptions: string[];
    data_gaps: string[];
  };
  manifest_sha256: string;
};
type Asset = { symbol: string; name: string; currency: string; quantity_precision: number };
type LedgerItem = components["schemas"]["LedgerEntry"];
type EntryKind = "deposit" | "purchase" | "sale" | "fee";
type EntryField = "amount" | "instrument" | "quantity" | "unit_price" | "fees";
type ReconciliationField = "statement_balance" | "tolerance";

function portfolioIdFromPath(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  return segments[0] === "portfolios" && segments.length > 1 ? segments[1] : "";
}

function sectionFromPath(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  return segments[0] === "portfolios" ? segments[2] ?? "" : "";
}

function importBatchIdFromPath(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  return segments[0] === "portfolios" && segments[2] === "imports" ? segments[3] ?? "" : "";
}

function simulationJobIdFromPath(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  return segments[0] === "portfolios" && segments[2] === "simulation" ? segments[3] ?? "" : "";
}

function reportJobIdFromPath(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  return segments[0] === "portfolios" && segments[2] === "reports" ? segments[3] ?? "" : "";
}

function routeHeadingId(pathname: string) {
  switch (sectionFromPath(pathname)) {
    case "":
      return portfolioIdFromPath(pathname) ? "valuation-heading" : "portfolio-list-heading";
    case "activity":
      return "activity-heading";
    case "imports":
      return "import-heading";
    case "reconciliation":
      return "reconciliation-heading";
    case "returns":
      return "returns-heading";
    case "simulation":
      return "simulation-heading";
    case "reports":
      return "reports-heading";
    default:
      return "portfolio-unavailable-heading";
  }
}

function portfolioPath(portfolioId: string, section = "") {
  return `/portfolios/${encodeURIComponent(portfolioId)}${section ? `/${section}` : ""}`;
}

function rememberLatestJob(portfolioId: string, kind: "simulation" | "report", jobId: string) {
  try {
    window.sessionStorage.setItem(`atlas:portfolio:${portfolioId}:latest-${kind}`, jobId);
  } catch {
    // The job URL remains available when browser storage is unavailable.
  }
}

function latestJobFromSession(portfolioId: string, kind: "simulation" | "report") {
  try {
    return window.sessionStorage.getItem(`atlas:portfolio:${portfolioId}:latest-${kind}`) ?? "";
  } catch {
    return "";
  }
}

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
  if (error instanceof ApiError && error.status === 401) return copy.sessionExpired;
  if (error instanceof ApiError && error.status >= 500) return copy.serviceUnavailable;
  if (error instanceof ApiError && error.status === 404) return copy.resourceUnavailable;
  if (error instanceof ApiError && /compare balances again/i.test(error.message)) return copy.reconciliationStale;
  if (error instanceof ApiError && /portfolio changed|preview identity/i.test(error.message)) return copy.stalePreview;
  if (error instanceof ApiError && error.status === 409) return copy.conflict;
  return error instanceof ApiError && error.message ? error.message : copy.unknownError;
}

function decimalParts(value: string) {
  const match = value.match(/^([+-]?)(\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  return { sign: match[1] === "-" ? -1 : 1, whole: match[2], fraction: match[3] ?? "" };
}

function compareDecimals(left: string, right: string) {
  const leftParts = decimalParts(left);
  const rightParts = decimalParts(right);
  if (!leftParts || !rightParts) return null;
  const scale = Math.max(leftParts.fraction.length, rightParts.fraction.length);
  const leftValue = BigInt(`${leftParts.whole}${leftParts.fraction.padEnd(scale, "0")}`) * BigInt(leftParts.sign);
  const rightValue = BigInt(`${rightParts.whole}${rightParts.fraction.padEnd(scale, "0")}`) * BigInt(rightParts.sign);
  return leftValue === rightValue ? 0 : leftValue < rightValue ? -1 : 1;
}

function isZeroDecimal(value: string) {
  const parts = decimalParts(value);
  return Boolean(parts && /^0+$/.test(`${parts.whole}${parts.fraction}`));
}

function isWithinTolerance(difference: string, tolerance: string) {
  const parts = decimalParts(difference);
  if (!parts) return false;
  const absoluteDifference = `${parts.whole}${parts.fraction ? `.${parts.fraction}` : ""}`;
  const comparison = compareDecimals(absoluteDifference, tolerance);
  return comparison !== null && comparison <= 0;
}

function moneyLabel(value: string | null | undefined, currency: string, maximumFractionDigits = 8) {
  if (value === null || value === undefined) return "—";
  if (!decimalParts(value)) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: Math.min(2, maximumFractionDigits),
    maximumFractionDigits,
  }).format(value as unknown as number);
}

function dateLabel(value: string, includeTime = false) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    ...(includeTime ? { timeStyle: "short" as const } : {}),
    timeZone: "UTC",
  }).format(new Date(value));
}

export default function PortfolioApp({ copy, introduction }: { copy: Copy; introduction: Introduction }) {
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const router = useRouter();
  const routePortfolioId = portfolioIdFromPath(pathname);
  const portfolioListRoute = pathname === "/portfolios";
  const routeSection = sectionFromPath(pathname);
  const routeImportBatchId = importBatchIdFromPath(pathname);
  const routeSimulationJobId = simulationJobIdFromPath(pathname);
  const routeReportJobId = reportJobIdFromPath(pathname);
  const [session, setSession] = useState<Session | null>(null);
  const [csrf, setCsrf] = useState("");
  const [portfolios, setPortfolios] = useState<Portfolio[]>([]);
  const accessiblePortfolioIds = useRef(new Set<string>());
  const [portfolioListReady, setPortfolioListReady] = useState(false);
  const [portfolioListError, setPortfolioListError] = useState(false);
  const [routePortfolioUnavailable, setRoutePortfolioUnavailable] = useState(false);
  const [selectedReadError, setSelectedReadError] = useState(false);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const selectedPortfolioId = useRef("");
  const activePortfolioRequest = useRef(0);
  const importPreviewRequest = useRef(0);
  const entrySubmissionInFlight = useRef(false);
  const focusSignInAfterSignOut = useRef(false);
  const signInHeadingRef = useRef<HTMLHeadingElement>(null);
  const [dashboard, setDashboard] = useState<(PositionView & { portfolio: Portfolio }) | null>(null);
  const [entries, setEntries] = useState<LedgerItem[]>([]);
  const [reconciliations, setReconciliations] = useState<Reconciliation[]>([]);
  const [attributionExample, setAttributionExample] = useState<AttributionExample | null>(null);
  const [simulationJob, setSimulationJob] = useState<SimulationJob | null>(null);
  const [simulationSubmitting, setSimulationSubmitting] = useState(false);
  const [reportJob, setReportJob] = useState<ReportJob | null>(null);
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportDownloading, setReportDownloading] = useState(false);
  const [reportDownloadErrorFor, setReportDownloadErrorFor] = useState<string | null>(null);
  const [reportDetailLoading, setReportDetailLoading] = useState(false);
  const [reportDetailError, setReportDetailError] = useState(false);
  const [reportReloadKey, setReportReloadKey] = useState(0);
  const reportDownloadButtonRef = useRef<HTMLButtonElement>(null);
  const regenerateReportButtonRef = useRef<HTMLButtonElement>(null);
  const [reportExpiryFocusRequest, setReportExpiryFocusRequest] = useState(0);
  const handledReportExpiryFocusRequest = useRef(0);
  const [entryPending, setEntryPending] = useState(false);
  const [entryKind, setEntryKind] = useState<EntryKind>("deposit");
  const [entryFieldErrors, setEntryFieldErrors] = useState<Partial<Record<EntryField, string>>>({});
  const [reconciliationFieldErrors, setReconciliationFieldErrors] = useState<Partial<Record<ReconciliationField, string>>>({});
  const [csvFileError, setCsvFileError] = useState("");
  const [selectedLoading, setSelectedLoading] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState("");
  const [preview, setPreview] = useState<ImportBatch | null>(null);
  const [importHistory, setImportHistory] = useState<ImportBatchSummary[]>([]);
  const [importHistoryTotal, setImportHistoryTotal] = useState(0);
  const [importHistoryOffset, setImportHistoryOffset] = useState(0);
  const [importHistoryLoading, setImportHistoryLoading] = useState(false);
  const [importHistoryError, setImportHistoryError] = useState(false);
  const [importHistoryReloadKey, setImportHistoryReloadKey] = useState(0);
  const [importDetailLoading, setImportDetailLoading] = useState(false);
  const [importDetailError, setImportDetailError] = useState(false);
  const [importDetailReloadKey, setImportDetailReloadKey] = useState(0);
  const [staleReconciliationIds, setStaleReconciliationIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const expireSession = useCallback(() => {
    focusSignInAfterSignOut.current = true;
    setSession({ authenticated: false, csrf_token: "" });
    setCsrf("");
    setPortfolios([]);
    accessiblePortfolioIds.current.clear();
    setPortfolioListReady(false);
    setPortfolioListError(false);
    setRoutePortfolioUnavailable(false);
    selectedPortfolioId.current = "";
    activePortfolioRequest.current += 1;
    setSelectedId("");
    setSelectedLoading(false);
    setDashboard(null);
    setEntries([]);
    setReconciliations([]);
    setAttributionExample(null);
    setSimulationJob(null);
    setSimulationSubmitting(false);
    setReportJob(null);
    setReportSubmitting(false);
    setReportDetailLoading(false);
    setReportDetailError(false);
    setPreview(null);
  }, []);

  function selectPortfolio(portfolioId: string) {
    if (selectedPortfolioId.current === portfolioId) return;
    activePortfolioRequest.current += 1;
    importPreviewRequest.current += 1;
    selectedPortfolioId.current = portfolioId;
    setSelectedId(portfolioId);
    setRoutePortfolioUnavailable(false);
    setDashboard(null);
    setEntries([]);
    setReconciliations([]);
    setAttributionExample(null);
    setSimulationJob(null);
    setSimulationSubmitting(false);
    setReportJob(null);
    setReportSubmitting(false);
    setReportDetailLoading(false);
    setReportDetailError(false);
    setEntryKind("deposit");
    setEntryFieldErrors({});
    setReconciliationFieldErrors({});
    setCsvFileError("");
    setSelectedLoading(Boolean(portfolioId && session?.authenticated));
    setSelectedReadError(false);
    setSelectedStatus(portfolioId ? copy.loading : "");
    setError("");
    setNotice("");
    setStaleReconciliationIds(new Set());
    setImportHistory([]);
    setImportHistoryTotal(0);
    setImportHistoryOffset(0);
    setImportHistoryError(false);
    setPreview((current) => current?.portfolio_id === portfolioId ? current : null);
  }

  const refreshPortfolios = useCallback(async () => {
    setPortfolioListError(false);
    setError("");
    try {
      const portfolioResult = await api<{ items: Portfolio[] }>("portfolios");
      accessiblePortfolioIds.current = new Set(portfolioResult.items.map((portfolio) => portfolio.id));
      setPortfolios(portfolioResult.items);
      setPortfolioListReady(true);
    } catch (reason) {
      setPortfolioListError(true);
      throw reason;
    }
    try {
      const assetResult = await api<{ items: Asset[] }>("assets");
      setAssets(assetResult.items);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      setError(localizedError(reason, copy));
    } finally {
      setPortfolioListReady(true);
    }
  }, [copy]);

  const refreshSelected = useCallback(async (portfolioId: string, announce = false) => {
    if (!portfolioId || selectedPortfolioId.current !== portfolioId || !accessiblePortfolioIds.current.has(portfolioId)) return;
    const requestId = ++activePortfolioRequest.current;
    setSelectedLoading(true);
    setSelectedReadError(false);
    if (announce) setSelectedStatus(copy.loading);
    try {
      const needsDashboard = routeSection === "" || routeSection === "reconciliation" || routeSection === "simulation";
      const needsEntries = routeSection === "activity";
      const needsReconciliations = routeSection === "reconciliation";
      const needsAttribution = routeSection === "returns";
      const [nextDashboard, entryResult, reconciliationResult, attributionResult] = await Promise.all([
        needsDashboard ? api<PositionView & { portfolio: Portfolio }>(`portfolios/${portfolioId}/dashboard`) : Promise.resolve(null),
        needsEntries ? api<{ items: LedgerItem[] }>(`portfolios/${portfolioId}/entries`) : Promise.resolve(null),
        needsReconciliations ? api<{ items: Reconciliation[] }>(`portfolios/${portfolioId}/reconciliations`) : Promise.resolve(null),
        needsAttribution ? api<AttributionExample>("analytics/returns/example") : Promise.resolve(null),
      ]);
      if (requestId !== activePortfolioRequest.current || selectedPortfolioId.current !== portfolioId) return;
      if (nextDashboard) setDashboard(nextDashboard);
      if (entryResult) setEntries(entryResult.items);
      if (reconciliationResult) setReconciliations(reconciliationResult.items);
      if (attributionResult) setAttributionExample(attributionResult);
      if (routeSection !== "imports") setPreview((current) => current?.portfolio_id === portfolioId ? current : null);
      if (announce) setSelectedStatus(copy.portfolioLoaded);
      setSelectedReadError(false);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        expireSession();
        setError(localizedError(reason, copy));
        return;
      }
      if (requestId === activePortfolioRequest.current && selectedPortfolioId.current === portfolioId) {
        setSelectedReadError(true);
        setError(localizedError(reason, copy));
        setSelectedStatus("");
      }
    } finally {
      if (requestId === activePortfolioRequest.current && selectedPortfolioId.current === portfolioId) {
        setSelectedLoading(false);
      }
    }
  }, [copy, expireSession, routeSection]);

  const refreshSelectedRef = useRef(refreshSelected);
  refreshSelectedRef.current = refreshSelected;

  useEffect(() => {
    let active = true;
    api<Session>("auth/session")
      .then((result) => {
        if (!active) return;
        setSession(result);
        setCsrf(result.csrf_token);
        if (result.authenticated) return refreshPortfolios();
      })
      .catch((reason) => {
        if (!active) return;
        if (reason instanceof ApiError && reason.status === 401) expireSession();
        setError(localizedError(reason, copy));
      })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [copy, expireSession, refreshPortfolios]);

  useEffect(() => {
    if (!session?.authenticated || !portfolioListReady) return;

    if (pathname === "/" || !pathname.startsWith("/portfolios")) {
      router.replace("/portfolios");
      return;
    }

    if (portfolioListRoute) {
      setRoutePortfolioUnavailable(false);
      if (selectedPortfolioId.current) selectPortfolio("");
      return;
    }

    if (!routePortfolioId) {
      router.replace("/portfolios");
      return;
    }

    const sectionIsSupported = ["", "activity", "imports", "reconciliation", "returns", "simulation", "reports"].includes(routeSection);
    if (!sectionIsSupported) {
      router.replace(portfolioPath(routePortfolioId));
      return;
    }

    if (!accessiblePortfolioIds.current.has(routePortfolioId)) {
      if (portfolioListError) return;
      setError("");
      setSelectedStatus("");
      if (selectedPortfolioId.current) selectPortfolio("");
      setRoutePortfolioUnavailable(true);
      return;
    }

    setRoutePortfolioUnavailable(false);
    if (selectedPortfolioId.current !== routePortfolioId) {
      selectPortfolio(routePortfolioId);
    }
  }, [pathname, portfolioListError, portfolioListReady, portfolioListRoute, routePortfolioId, routeSection, router, session?.authenticated]);

  useEffect(() => {
    if (session?.authenticated && selectedId) void refreshSelected(selectedId, true);
  }, [session?.authenticated, selectedId, refreshSelected]);

  useEffect(() => {
    if (routeSection !== "imports" || selectedId !== routePortfolioId || !selectedId) return;
    if (!routeImportBatchId) {
      setPreview(null);
      setImportDetailLoading(false);
      setImportDetailError(false);
      return;
    }
    if (preview?.id === routeImportBatchId && preview.portfolio_id === selectedId) return;

    let active = true;
    const requestPath = pathname;
    setImportDetailLoading(true);
    setImportDetailError(false);
    api<ImportBatch>(`portfolios/${selectedId}/imports/${encodeURIComponent(routeImportBatchId)}`)
      .then((batch) => {
        if (!active || selectedPortfolioId.current !== selectedId || pathnameRef.current !== requestPath) return;
        setPreview(batch);
      })
      .catch((reason) => {
        if (!active || selectedPortfolioId.current !== selectedId || pathnameRef.current !== requestPath) return;
        if (reason instanceof ApiError && reason.status === 401) expireSession();
        setImportDetailError(true);
        setError(localizedError(reason, copy));
      })
      .finally(() => {
        if (active && pathnameRef.current === requestPath) setImportDetailLoading(false);
      });
    return () => { active = false; };
  }, [copy, expireSession, pathname, preview?.id, preview?.portfolio_id, routeImportBatchId, routeSection, selectedId, routePortfolioId, importDetailReloadKey]);

  useEffect(() => {
    if (routeSection !== "imports" || routeImportBatchId || selectedId !== routePortfolioId || !selectedId) {
      setImportHistoryLoading(false);
      return;
    }
    let active = true;
    const requestPath = pathname;
    const portfolioId = selectedId;
    const limit = 25;
    setImportHistoryLoading(true);
    setImportHistoryError(false);
    api<ImportHistoryPage>(`portfolios/${portfolioId}/imports?limit=${limit}&offset=${importHistoryOffset}`)
      .then((result) => {
        if (!active || selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) return;
        setImportHistory(result.items);
        setImportHistoryTotal(result.total);
      })
      .catch((reason) => {
        if (!active || selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) return;
        if (reason instanceof ApiError && reason.status === 401) expireSession();
        setImportHistoryError(true);
        setError(localizedError(reason, copy));
      })
      .finally(() => {
        if (active && pathnameRef.current === requestPath) setImportHistoryLoading(false);
      });
    return () => { active = false; };
  }, [copy, expireSession, importHistoryOffset, importHistoryReloadKey, pathname, routeImportBatchId, routeSection, routePortfolioId, selectedId]);

  useEffect(() => {
    if (routeSection !== "simulation" || routeSimulationJobId || !routePortfolioId || selectedId !== routePortfolioId) return;
    const latestJobId = latestJobFromSession(routePortfolioId, "simulation");
    if (latestJobId) {
      router.replace(`${portfolioPath(routePortfolioId, "simulation")}/${encodeURIComponent(latestJobId)}`);
    }
  }, [routePortfolioId, routeSection, routeSimulationJobId, router, selectedId]);

  useEffect(() => {
    if (routeSection !== "simulation" || !routeSimulationJobId || selectedId !== routePortfolioId || !selectedId) {
      if (!routeSimulationJobId) setSimulationJob(null);
      return;
    }
    let active = true;
    let inFlight = false;
    let timer: number | undefined;
    const portfolioId = selectedId;
    const jobId = routeSimulationJobId;
    const requestPath = pathname;
    const requestGeneration = activePortfolioRequest.current;
    const loadJob = async () => {
      if (!active || inFlight) return;
      inFlight = true;
      try {
        const job = await api<SimulationJob>(`portfolios/${portfolioId}/simulations/${encodeURIComponent(jobId)}`);
        if (!active || selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath || activePortfolioRequest.current !== requestGeneration) return;
        setSimulationJob(job);
        setError("");
        if (["completed", "failed", "expired"].includes(job.status) && timer !== undefined) window.clearInterval(timer);
      } catch (reason) {
        if (!active || selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath || activePortfolioRequest.current !== requestGeneration) return;
        if (reason instanceof ApiError && reason.status === 401) {
          expireSession();
          if (timer !== undefined) window.clearInterval(timer);
          return;
        }
        setError(localizedError(reason, copy));
        if (reason instanceof ApiError && reason.status < 500 && reason.status !== 429) {
          if (timer !== undefined) window.clearInterval(timer);
        }
      } finally {
        inFlight = false;
      }
    };
    setSimulationJob((current) => current?.id === jobId && current.portfolio_id === portfolioId ? current : null);
    void loadJob();
    timer = window.setInterval(() => void loadJob(), 1000);
    return () => {
      active = false;
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, [copy, expireSession, pathname, routePortfolioId, routeSection, routeSimulationJobId, selectedId]);

  useEffect(() => {
    if (routeSection !== "reports" || routeReportJobId || !routePortfolioId || selectedId !== routePortfolioId) return;
    const latestJobId = latestJobFromSession(routePortfolioId, "report");
    if (latestJobId) {
      router.replace(`${portfolioPath(routePortfolioId, "reports")}/${encodeURIComponent(latestJobId)}`);
    }
  }, [routePortfolioId, routeReportJobId, routeSection, router, selectedId]);

  useEffect(() => {
    if (routeSection !== "reports" || !routeReportJobId || selectedId !== routePortfolioId || !selectedId) {
      if (!routeReportJobId) {
        setReportJob(null);
        setReportDetailLoading(false);
        setReportDetailError(false);
      }
      return;
    }
    let active = true;
    let inFlight = false;
    let timer: number | undefined;
    const portfolioId = selectedId;
    const reportId = routeReportJobId;
    const requestPath = pathname;
    const requestGeneration = activePortfolioRequest.current;
    setReportDetailLoading(true);
    setReportDetailError(false);
    const loadReport = async () => {
      if (!active || inFlight) return;
      inFlight = true;
      try {
        const job = await api<ReportJob>(`portfolios/${portfolioId}/reports/${encodeURIComponent(reportId)}`);
        if (!active || selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath || activePortfolioRequest.current !== requestGeneration) return;
        if (job.status === "expired") markReportExpired(job, true);
        else setReportJob((current) => current?.id === job.id && current.status === "expired" ? current : job);
        setReportDetailError(false);
        setReportDetailLoading(false);
        setError("");
        if (["completed", "failed", "expired"].includes(job.status) && timer !== undefined) window.clearInterval(timer);
      } catch (reason) {
        if (!active || selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath || activePortfolioRequest.current !== requestGeneration) return;
        if (reason instanceof ApiError && reason.status === 401) {
          expireSession();
          setReportDetailLoading(false);
          if (timer !== undefined) window.clearInterval(timer);
          return;
        }
        setReportJob(null);
        setReportDetailLoading(false);
        setReportDetailError(true);
        if (reason instanceof ApiError && reason.status < 500 && reason.status !== 429 && timer !== undefined) window.clearInterval(timer);
      } finally {
        inFlight = false;
      }
    };
    setReportJob((current) => current?.id === reportId && current.portfolio_id === portfolioId ? current : null);
    void loadReport();
    timer = window.setInterval(() => void loadReport(), 1000);
    return () => {
      active = false;
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, [copy, expireSession, pathname, reportReloadKey, routePortfolioId, routeReportJobId, routeSection, selectedId]);

  useEffect(() => {
    if (reportJob?.status !== "completed" || !reportJob.expires_at || routeSection !== "reports") return;
    let active = true;
    let inFlight = false;
    let timer: number | undefined;
    const portfolioId = reportJob.portfolio_id;
    const reportId = reportJob.id;
    const requestPath = pathname;
    const requestGeneration = activePortfolioRequest.current;
    const scheduleExpiryCheck = (expiresAt: string) => {
      if (timer !== undefined) window.clearTimeout(timer);
      const untilExpiry = Date.parse(expiresAt) - Date.now();
      const delay = !Number.isFinite(untilExpiry) || untilExpiry <= 0
        ? 30_000
        : Math.max(1000, Math.min(untilExpiry, 2_147_000_000));
      timer = window.setTimeout(() => void refreshExpiryStatus(), delay);
    };
    const refreshExpiryStatus = async () => {
      if (!active || inFlight) return;
      inFlight = true;
      try {
        const job = await api<ReportJob>(`portfolios/${portfolioId}/reports/${encodeURIComponent(reportId)}`);
        if (!active || selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath || activePortfolioRequest.current !== requestGeneration) return;
        if (job.status === "expired") markReportExpired(job, true);
        else setReportJob((current) => current?.id === job.id && current.status === "expired" ? current : job);
        if (job.status === "completed" && job.expires_at) scheduleExpiryCheck(job.expires_at);
      } catch (reason) {
        if (reason instanceof ApiError && reason.status === 401) expireSession();
        if (active) timer = window.setTimeout(() => void refreshExpiryStatus(), 5000);
      } finally {
        inFlight = false;
      }
    };
    const handleVisibilityChange = () => {
      if (!document.hidden) void refreshExpiryStatus();
    };
    scheduleExpiryCheck(reportJob.expires_at);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [expireSession, pathname, reportJob?.expires_at, reportJob?.id, reportJob?.portfolio_id, reportJob?.status, routeSection]);

  useEffect(() => {
    if (
      reportJob?.status === "expired"
      && reportExpiryFocusRequest > handledReportExpiryFocusRequest.current
    ) {
      handledReportExpiryFocusRequest.current = reportExpiryFocusRequest;
      regenerateReportButtonRef.current?.focus();
    }
  }, [reportExpiryFocusRequest, reportJob?.status]);

  useEffect(() => {
    if (!session?.authenticated || loading || pathname === "/" || !portfolioListReady) return;
    if (routePortfolioId && (routePortfolioUnavailable || selectedLoading || selectedId !== routePortfolioId)) return;

    const headingId = routePortfolioUnavailable ? "portfolio-unavailable-heading" : routeHeadingId(pathname);
    const heading = document.getElementById(headingId);
    if (!heading) return;
    const storageKey = "atlas-workspace-route";
    try {
      const previousPathname = window.sessionStorage.getItem(storageKey);
      if (previousPathname === null) {
        window.sessionStorage.setItem(storageKey, pathname);
        return;
      }
      if (previousPathname === pathname) return;
      window.sessionStorage.setItem(storageKey, pathname);
    } catch {
      // Route focus should not depend on storage being available.
    }
    window.requestAnimationFrame(() => {
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start" });
    });
  }, [loading, pathname, portfolioListReady, routePortfolioId, routePortfolioUnavailable, selectedId, selectedLoading, session?.authenticated]);

  useEffect(() => {
    if (routeSection !== "activity" || selectedLoading || !selectedId || selectedId !== routePortfolioId) return;
    const focusEntry = () => {
      const entry = document.getElementById(window.location.hash.slice(1));
      if (!entry) return;
      window.requestAnimationFrame(() => {
        entry.focus({ preventScroll: true });
        entry.scrollIntoView({ block: "center" });
      });
    };
    focusEntry();
    window.addEventListener("hashchange", focusEntry);
    return () => window.removeEventListener("hashchange", focusEntry);
  }, [entries, pathname, routePortfolioId, routeSection, selectedId, selectedLoading]);

  useEffect(() => {
    if (!session?.authenticated && focusSignInAfterSignOut.current) {
      signInHeadingRef.current?.focus();
      focusSignInAfterSignOut.current = false;
    }
  }, [session?.authenticated]);

  useEffect(() => {
    if (!preview || routeSection !== "imports" || routeImportBatchId !== preview.id || !selectedId || !["queued", "processing"].includes(preview.status)) return;
    let active = true;
    const portfolioId = selectedId;
    const batchId = preview.id;
    const timer = window.setInterval(() => {
      api<ImportBatch>(`portfolios/${portfolioId}/imports/${batchId}`)
        .then((next) => {
          if (!active || selectedPortfolioId.current !== portfolioId) return;
          setPreview((current) => current?.id === batchId && current.portfolio_id === portfolioId ? next : current);
          if (!["queued", "processing"].includes(next.status)) void refreshSelected(portfolioId);
        })
        .catch((reason) => {
          if (active && selectedPortfolioId.current === portfolioId) setError(localizedError(reason, copy));
        });
    }, 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [copy, preview, refreshSelected, routeImportBatchId, routeSection, selectedId]);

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
      accessiblePortfolioIds.current.add(portfolio.id);
      setPortfolios((current) => [...current, portfolio]);
      selectPortfolio(portfolio.id);
      router.push(portfolioPath(portfolio.id));
      form.reset();
      setNotice(copy.success);
    });
  }

  async function createEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const portfolio = portfolios.find((item) => item.id === selectedId);
    if (!selectedId || !portfolio || entrySubmissionInFlight.current) return;
    const requestPortfolioId = selectedId;
    const requestPath = pathnameRef.current;
    const requestGeneration = activePortfolioRequest.current;
    entrySubmissionInFlight.current = true;
    setEntryPending(true);
    try {
      const portfolioId = requestPortfolioId;
      const form = event.currentTarget;
      const data = new FormData(form);
      const kind = String(data.get("kind")) as EntryKind;
      const body: Record<string, string> = { kind, currency: portfolio.base_currency, fees: String(data.get("fees") || "0") };
      if (kind === "deposit" || kind === "fee") {
        body.amount = String(data.get("amount"));
      } else {
        body.instrument = String(data.get("instrument"));
        body.quantity = String(data.get("quantity"));
        body.unit_price = String(data.get("unit_price"));
      }
      const idempotencyKey = key();
      const requestPath = pathnameRef.current;
      const requestGeneration = activePortfolioRequest.current;
      setError("");
      setNotice("");
      setEntryFieldErrors({});
      await api(`portfolios/${portfolioId}/entries`, { method: "POST", csrf, idempotencyKey, body });
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath || activePortfolioRequest.current !== requestGeneration) {
        if (selectedPortfolioId.current === portfolioId && accessiblePortfolioIds.current.has(portfolioId)) {
          await Promise.all([refreshSelectedRef.current(portfolioId), refreshPortfolios()]);
        }
        return;
      }
      form.reset();
      setEntryKind("deposit");
      setNotice(copy.success);
      await Promise.all([refreshSelected(portfolioId), refreshPortfolios()]);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        expireSession();
        setError(localizedError(reason, copy));
        return;
      }
      if (selectedPortfolioId.current !== requestPortfolioId || pathnameRef.current !== requestPath || activePortfolioRequest.current !== requestGeneration) return;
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

  async function createSimulation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const portfolioId = selectedPortfolioId.current;
    const portfolio = portfolios.find((item) => item.id === portfolioId);
    if (!portfolioId || !portfolio || !accessiblePortfolioIds.current.has(portfolioId) || simulationSubmitting) return;

    const form = new FormData(event.currentTarget);
    const requestPath = pathnameRef.current;
    const request: SimulationRequest = {
      valuation_id: "00000000-0000-0000-0000-000000000000",
      kind: String(form.get("kind")) as SimulationRequest["kind"],
      instrument: String(form.get("instrument")),
      quantity: String(form.get("quantity")),
      fees: String(form.get("fees") || "0"),
    };
    setSimulationSubmitting(true);
    setError("");
    setNotice("");
    try {
      const asOf = new Date().toISOString();
      const valuation = await api<components["schemas"]["ValuationRun"]>(`portfolios/${portfolioId}/valuations`, {
        method: "POST",
        csrf,
        body: { valuation_at: asOf, knowledge_cutoff: asOf },
      });
      request.valuation_id = valuation.id;
      const job = await api<SimulationJob>(`portfolios/${portfolioId}/simulations`, {
        method: "POST",
        csrf,
        idempotencyKey: key(),
        body: request,
      });
      rememberLatestJob(portfolioId, "simulation", job.id);
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) return;
      setSimulationJob(job);
      setNotice(copy.simulationAccepted);
      router.push(`${portfolioPath(portfolioId, "simulation")}/${encodeURIComponent(job.id)}`);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      if (selectedPortfolioId.current === portfolioId && pathnameRef.current === requestPath) {
        setError(localizedError(reason, copy));
      }
    } finally {
      if (selectedPortfolioId.current === portfolioId) {
        setSimulationSubmitting(false);
      }
    }
  }

  async function replaySimulation() {
    const portfolioId = selectedPortfolioId.current;
    const sourceJobId = simulationJob?.id;
    if (!portfolioId || !sourceJobId || simulationJob?.status !== "completed" || simulationSubmitting) return;
    const requestPath = pathnameRef.current;
    setSimulationSubmitting(true);
    setError("");
    setNotice("");
    try {
      const repeated = await api<SimulationJob>(`portfolios/${portfolioId}/simulations/${encodeURIComponent(sourceJobId)}`, {
        method: "POST",
        csrf,
        idempotencyKey: key(),
      });
      rememberLatestJob(portfolioId, "simulation", repeated.id);
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) return;
      setSimulationJob(repeated);
      setNotice(copy.simulationAccepted);
      router.push(`${portfolioPath(portfolioId, "simulation")}/${encodeURIComponent(repeated.id)}`);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      if (selectedPortfolioId.current === portfolioId && pathnameRef.current === requestPath) {
        setError(localizedError(reason, copy));
      }
    } finally {
      if (selectedPortfolioId.current === portfolioId) setSimulationSubmitting(false);
    }
  }

  async function createReportFor(simulationJobId: string) {
    const portfolioId = selectedPortfolioId.current;
    if (!portfolioId || !simulationJobId || reportSubmitting) return;
    const requestPath = pathnameRef.current;
    const request: CreateReportRequest = { simulation_job_id: simulationJobId };
    setReportSubmitting(true);
    setError("");
    setNotice("");
    try {
      const job = await api<ReportJob>(`portfolios/${portfolioId}/reports`, {
        method: "POST",
        csrf,
        idempotencyKey: key(),
        body: request,
      });
      rememberLatestJob(portfolioId, "report", job.id);
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) return;
      setReportJob(job);
      setNotice(copy.reportAccepted);
      router.push(`${portfolioPath(portfolioId, "reports")}/${encodeURIComponent(job.id)}`);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      if (selectedPortfolioId.current === portfolioId && pathnameRef.current === requestPath) {
        setError(localizedError(reason, copy));
      }
    } finally {
      if (selectedPortfolioId.current === portfolioId) setReportSubmitting(false);
    }
  }

  async function retryReport() {
    const portfolioId = selectedPortfolioId.current;
    const reportId = reportJob?.id;
    if (!portfolioId || !reportId || reportJob?.status !== "failed" || reportSubmitting) return;
    const requestPath = pathnameRef.current;
    setReportSubmitting(true);
    setError("");
    try {
      const job = await api<ReportJob>(`portfolios/${portfolioId}/reports/${encodeURIComponent(reportId)}/retry`, {
        method: "POST",
        csrf,
      });
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) return;
      setReportJob(job);
      setReportReloadKey((value) => value + 1);
      setNotice(copy.reportAccepted);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      if (selectedPortfolioId.current === portfolioId && pathnameRef.current === requestPath) {
        setError(localizedError(reason, copy));
      }
    } finally {
      if (selectedPortfolioId.current === portfolioId) setReportSubmitting(false);
    }
  }

  function markReportExpired(job: ReportJob, focusIfDownloadIsActive: boolean) {
    if (focusIfDownloadIsActive && document.activeElement === reportDownloadButtonRef.current) {
      setReportExpiryFocusRequest((request) => request + 1);
    }
    setReportJob((current) => current?.id === job.id
      && current.portfolio_id === job.portfolio_id
      && current.status === "expired"
      ? current
      : job);
  }

  async function downloadReport() {
    const job = reportJob;
    const portfolioId = selectedPortfolioId.current;
    if (!job || job.status !== "completed" || !portfolioId || reportDownloading) return;
    const requestPath = pathnameRef.current;
    const isCurrentReport = () => selectedPortfolioId.current === portfolioId
      && pathnameRef.current === requestPath
      && routeReportJobId === job.id;
    setReportDownloading(true);
    setReportDownloadErrorFor(null);
    try {
      const response = await fetch(`/api/v1/portfolios/${encodeURIComponent(portfolioId)}/reports/${encodeURIComponent(job.id)}/download`, {
        cache: "no-store",
      });
      if (!isCurrentReport()) return;
      if (response.status === 410) {
        setReportExpiryFocusRequest((request) => request + 1);
        markReportExpired({ ...job, status: "expired" }, false);
        return;
      }
      if (response.status === 401) {
        expireSession();
        return;
      }
      if (!response.ok) {
        setReportDownloadErrorFor(job.id);
        return;
      }
      const contentDisposition = response.headers.get("content-disposition") ?? "";
      const encodedFilename = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      const plainFilename = contentDisposition.match(/filename="?([^";]+)"?/i)?.[1];
      const filename = decodeURIComponent(encodedFilename ?? plainFilename ?? `atlas-scenario-report-${job.id}.json`).replace(/[\\/]/g, "_");
      const blob = await response.blob();
      if (!isCurrentReport()) return;
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      if (isCurrentReport()) setReportDownloadErrorFor(job.id);
    } finally {
      setReportDownloading(false);
    }
  }

  async function createPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const portfolioId = selectedPortfolioId.current;
    if (!portfolioId) return;
    const requestId = ++importPreviewRequest.current;
    const requestPath = pathnameRef.current;
    const data = new FormData(event.currentTarget);
    setCsvFileError("");
    setError("");
    setNotice("");
    try {
      const next = await api<ImportBatch>(`portfolios/${portfolioId}/imports`, { method: "POST", csrf, body: data });
      if (requestId !== importPreviewRequest.current || selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) return;
      setPreview(next);
      router.push(`${portfolioPath(portfolioId, "imports")}/${encodeURIComponent(next.id)}`);
    } catch (reason) {
      if (requestId !== importPreviewRequest.current || selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) return;
      if (reason instanceof ApiError && reason.status === 401) {
        expireSession();
        setError(localizedError(reason, copy));
        return;
      }
      if (reason instanceof ApiError && [413, 415, 422].includes(reason.status)) {
        setError("");
        setCsvFileError(localizedError(reason, copy));
        window.requestAnimationFrame(() => document.getElementById("csv-file")?.focus());
      } else {
        setError(localizedError(reason, copy));
      }
    }
  }

  async function confirmPreview() {
    const portfolioId = selectedPortfolioId.current;
    if (!preview?.can_confirm || !portfolioId || preview.portfolio_id !== portfolioId || routeImportBatchId !== preview.id) return;
    const currentPreview = preview;
    const requestPath = pathnameRef.current;
    setError("");
    setNotice("");
    try {
      const result = await api<{ id: string; status: string }>(`portfolios/${portfolioId}/imports/${currentPreview.id}/confirm`, {
        method: "POST",
        csrf,
        body: {
          file_hash: currentPreview.file_hash,
          mapping_version: currentPreview.mapping_version,
          mapping_hash: currentPreview.mapping_hash,
          base_version: currentPreview.base_version,
        },
      });
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath || routeImportBatchId !== currentPreview.id) return;
      setPreview({ ...currentPreview, status: result.status as ImportBatch["status"], can_confirm: false, can_resume: result.status === "queued" || result.status === "processing" });
      setNotice(copy.success);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        expireSession();
        setError(localizedError(reason, copy));
        return;
      }
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) return;
      setError(localizedError(reason, copy));
    }
  }

  async function resumePreview() {
    const portfolioId = selectedPortfolioId.current;
    if (!preview?.can_resume || !portfolioId || preview.portfolio_id !== portfolioId || routeImportBatchId !== preview.id) return;
    const currentPreview = preview;
    const requestPath = pathnameRef.current;
    setError("");
    setNotice("");
    try {
      await api(`portfolios/${portfolioId}/imports/${currentPreview.id}/resume`, { method: "POST", csrf });
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath || routeImportBatchId !== currentPreview.id) return;
      setPreview({ ...currentPreview, status: "queued", can_confirm: false, can_resume: true });
      setNotice(copy.success);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        expireSession();
        setError(localizedError(reason, copy));
        return;
      }
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) return;
      setError(localizedError(reason, copy));
    }
  }

  async function createReconciliation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !dashboard || dashboard.portfolio_id !== selectedId) return;
    const portfolioId = selectedId;
    const requestPath = pathnameRef.current;
    const form = event.currentTarget;
    const data = new FormData(form);
    setReconciliationFieldErrors({});
    setError("");
    setNotice("");
    try {
      await api(`portfolios/${portfolioId}/reconciliations`, {
        method: "POST",
        csrf,
        body: {
          statement_balance: String(data.get("statement_balance")),
          tolerance: String(data.get("tolerance") || "0.01"),
          currency: dashboard.currency,
        },
      });
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) {
        if (selectedPortfolioId.current === portfolioId && accessiblePortfolioIds.current.has(portfolioId)) {
          await refreshSelectedRef.current(portfolioId);
        }
        return;
      }
      form.reset();
      setNotice(copy.success);
      await refreshSelectedRef.current(portfolioId);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        expireSession();
        setError(localizedError(reason, copy));
        return;
      }
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) return;
      const fields = reconciliationErrorFields(reason);
      if (fields.length > 0) setError("");
      else setError(localizedError(reason, copy));
      const fieldError = localizedError(reason, copy);
      const nextErrors = Object.fromEntries(fields.map((field) => [field, fieldError || copy.fieldError])) as Partial<Record<ReconciliationField, string>>;
      setReconciliationFieldErrors(nextErrors);
      const firstField = fields[0];
      if (firstField) {
        const id = firstField === "statement_balance" ? "statement-balance" : "reconciliation-tolerance";
        window.requestAnimationFrame(() => document.getElementById(id)?.focus());
      }
    }
  }

  async function applyFee(record: Reconciliation) {
    const portfolioId = selectedId;
    if (!portfolioId || dashboard?.portfolio.version !== record.portfolio_version || compareDecimals(record.difference, record.tolerance) !== 1 || staleReconciliationIds.has(record.id)) return;
    const requestPath = pathnameRef.current;
    setError("");
    setNotice("");
    try {
      await api(`portfolios/${portfolioId}/reconciliations/${record.id}/adjustments`, {
        method: "POST",
        csrf,
        idempotencyKey: key(),
        body: { amount: record.difference },
      });
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) {
        if (selectedPortfolioId.current === portfolioId && accessiblePortfolioIds.current.has(portfolioId)) {
          await refreshSelectedRef.current(portfolioId);
        }
        return;
      }
      setNotice(copy.success);
      await refreshSelectedRef.current(portfolioId);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        expireSession();
        setError(localizedError(reason, copy));
        return;
      }
      if (selectedPortfolioId.current !== portfolioId || pathnameRef.current !== requestPath) return;
      if (reason instanceof ApiError && /compare balances again/i.test(reason.message)) {
        setStaleReconciliationIds((current) => new Set(current).add(record.id));
        await refreshSelectedRef.current(portfolioId);
      }
      setError(localizedError(reason, copy));
    }
  }

  async function signOut() {
    setError("");
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", headers: { "x-csrf-token": csrf } });
      if (!response.ok) throw new Error("logout failed");
      focusSignInAfterSignOut.current = true;
      setSession({ authenticated: false, csrf_token: "" });
      setPortfolios([]);
      accessiblePortfolioIds.current.clear();
      setPortfolioListReady(false);
      setPortfolioListError(false);
      setSelectedReadError(false);
      selectPortfolio("");
      setPreview(null);
      setCsrf("");
    } catch {
      setError(copy.unknownError);
    }
  }

  const navigationPortfolioId = routePortfolioId && accessiblePortfolioIds.current.has(routePortfolioId)
    ? routePortfolioId
    : selectedId;
  const pickerPortfolioId = navigationPortfolioId;
  const activePortfolio = portfolios.find((portfolio) => portfolio.id === pickerPortfolioId);
  const reportManifest = reportJob
    ? reportJob.input_manifest as unknown as ScenarioReportManifest
    : null;
  const portfolioPanel = (
    <article className="panel portfolio-panel">
      <p className="eyebrow">Workspace</p>
      <h2 id="portfolio-heading" tabIndex={-1}>{copy.createPortfolio}</h2>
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
    </article>
  );
  const workspaceBar = (
    <div className="workspace-bar">
      <div className="workspace-context">
        {portfolios.length > 0 && <div className="portfolio-switcher">
          <label htmlFor="portfolio-select">{copy.choosePortfolio}</label>
          <select id="portfolio-select" value={pickerPortfolioId} onChange={(event) => router.push(portfolioPath(event.target.value))}>
            <option value="" disabled>{copy.choosePortfolio}</option>
            {portfolios.map((portfolio) => <option key={portfolio.id} value={portfolio.id}>{portfolio.name}</option>)}
          </select>
        </div>}
        {activePortfolio && <p>{copy.baseCurrency}: <strong>{activePortfolio.base_currency}</strong></p>}
      </div>
      <div className="workspace-account">
        <p>{copy.signedInAs} <strong>{session?.user?.display_name ?? session?.user?.email}</strong></p>
        <button type="button" className="quiet-button" onClick={signOut}>{copy.signOut}</button>
      </div>
    </div>
  );
  const navigationItems = [
    { label: copy.portfolios, href: "/portfolios", active: portfolioListRoute },
    {
      label: copy.overview,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId) : "",
      active: Boolean(selectedId && !routeSection),
    },
    {
      label: copy.activity,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId, "activity") : "",
      active: Boolean(selectedId && routeSection === "activity"),
    },
    {
      label: copy.returns,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId, "returns") : "",
      active: Boolean(selectedId && routeSection === "returns"),
    },
    {
      label: copy.simulation,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId, "simulation") : "",
      active: Boolean(selectedId && routeSection === "simulation"),
    },
    {
      label: copy.reports,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId, "reports") : "",
      active: Boolean(selectedId && routeSection === "reports"),
    },
    {
      label: copy.imports,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId, "imports") : "",
      active: Boolean(selectedId && routeSection === "imports"),
    },
    {
      label: copy.reconciliationNav,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId, "reconciliation") : "",
      active: Boolean(selectedId && routeSection === "reconciliation"),
    },
  ];
  const workspaceNavigation = (
    <nav className="workspace-navigation" aria-label={copy.workspaceNavigation}>
      <ul>
        {navigationItems.map((item) => (
          <li key={item.label}>
            {item.href
              ? <Link className="workspace-navigation-link" href={item.href} aria-current={item.active ? "page" : undefined}>{item.label}</Link>
              : <span className="workspace-navigation-link is-disabled" aria-disabled="true">{item.label}</span>}
          </li>
        ))}
      </ul>
    </nav>
  );
  const workspaceMessages = (
    <>
      {error && <div role="alert" className="error-message"><p>{error}</p>{portfolioListError && <button type="button" onClick={() => void refreshPortfolios()}>{copy.retry}</button>}{selectedReadError && selectedId && <button type="button" onClick={() => void refreshSelected(selectedId, true)}>{copy.retry}</button>}{importDetailError && <button type="button" onClick={() => setImportDetailReloadKey((value) => value + 1)}>{copy.retry}</button>}</div>}
      {notice && <p role="status" className="success-message">{notice}</p>}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{selectedStatus}</p>
    </>
  );
  const routeSelectionPending = Boolean(
    routePortfolioId
    && !routePortfolioUnavailable
    && (!portfolioListReady || selectedLoading || selectedId !== routePortfolioId),
  );

  if (loading || (pathname === "/" && session?.authenticated)) {
    return <p className="loading" role="status">{copy.loading}</p>;
  }
  if (!session?.authenticated) {
    return (
      <section className="signin-card" aria-labelledby="signin-heading">
        <p className="eyebrow">Atlas demo</p>
        <h1>{introduction.headline}</h1>
        <p className="intro">{introduction.intro}</p>
        <p className="note">{introduction.environment}</p>
        <h2 ref={signInHeadingRef} id="signin-heading" tabIndex={-1}>{copy.notSignedIn}</h2>
        <a className="button-link" href="http://localhost:8000/auth/login">{copy.signIn}</a>
        <p className="demo-accounts">{copy.demoAccounts}</p>
        {error && <p role="alert" className="error-message">{error}</p>}
      </section>
    );
  }

  const currency = dashboard?.currency ?? portfolios.find((item) => item.id === selectedId)?.base_currency ?? "BRL";

  if (routePortfolioUnavailable) {
    return (
      <section className="workspace" aria-label={copy.workspace}>
        {workspaceBar}
        {workspaceNavigation}
        {workspaceMessages}
        <div className="unavailable-portfolio panel">
          <h1 id="portfolio-unavailable-heading" tabIndex={-1}>{copy.portfolioUnavailable}</h1>
          <Link className="button-link" href="/portfolios">{copy.portfolios}</Link>
        </div>
      </section>
    );
  }

  if (routeSelectionPending) {
    return (
      <section className="workspace" aria-label={copy.workspace}>
        {workspaceBar}
        {workspaceNavigation}
        {workspaceMessages}
        <div className="workspace-grid">
          {portfolioPanel}
        </div>
        <p className="loading" role="status">{copy.loading}</p>
      </section>
    );
  }

  if (portfolioListRoute) {
    return (
      <section className="workspace" aria-label={copy.workspace}>
        {workspaceBar}
        {workspaceNavigation}
        {workspaceMessages}
        <div className="portfolio-index">
          <h1 id="portfolio-list-heading" tabIndex={-1}>{copy.portfolios}</h1>
          {portfolioPanel}
          <article className="panel portfolio-list-panel">
            <h2>{copy.availablePortfolios}</h2>
            {portfolios.length > 0
              ? <ul className="portfolio-list">
                  {portfolios.map((portfolio) => (
                    <li key={portfolio.id}>
                      <Link href={portfolioPath(portfolio.id)}>
                        <span>{portfolio.name}</span>
                        <span className="portfolio-currency">{copy.baseCurrency}: {portfolio.base_currency}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              : <p className="supporting-copy">{copy.noPortfolio}</p>}
          </article>
        </div>
      </section>
    );
  }

  return (
    <section className="workspace" aria-label={copy.workspace}>
      {workspaceBar}
      {workspaceNavigation}
      {workspaceMessages}
      <div className="workspace-grid" aria-busy={selectedLoading}>
        {!selectedId && <article className="panel empty-panel"><h1>{copy.noPortfolio}</h1></article>}

        {selectedId && routeSection === "" && dashboard && <article className="panel metrics-panel overview-panel">
          <p className="eyebrow">{copy.overview}</p>
          <h1 id="valuation-heading" tabIndex={-1}>{dashboard.portfolio.name}</h1>
          <p className="supporting-copy">{copy.baseCurrency}: {dashboard.currency} · {copy.fictionalDemoData}</p>
          <div className="metric-grid metric-grid-three">
            <div><span>{copy.portfolioValue}</span><strong>{moneyLabel(dashboard.portfolio_value, currency)}</strong></div>
            <div><span>{copy.cash}</span><strong>{moneyLabel(dashboard.cash, currency)}</strong></div>
            <div><span>{copy.positionValue}</span><strong>{moneyLabel(dashboard.position_value, currency)}</strong></div>
          </div>
          {dashboard.completeness === "incomplete" && <p className="incomplete-message" role="status">{copy.incomplete}</p>}
          <div className="table-scroll" role="region" aria-label={copy.tableCaption} tabIndex={0}>
            <table>
              <caption>{copy.tableCaption}</caption>
              <thead><tr><th scope="col">{copy.instrument}</th><th scope="col">{copy.quantity}</th><th scope="col">{copy.averageCost}</th><th scope="col">{copy.marketValue}</th><th scope="col">{copy.priceSource}</th><th scope="col">{copy.priceQuality}</th></tr></thead>
              <tbody>
                {dashboard.positions.length === 0 && <tr><td colSpan={6}>{copy.noEntries}</td></tr>}
                {dashboard.positions.map((position) => <tr key={position.instrument}>
                  <th scope="row">{position.instrument}</th>
                  <td>{position.quantity}</td>
                  <td>{moneyLabel(position.average_cost, currency, 8)}</td>
                  <td>{moneyLabel(position.market_value, currency)}</td>
                  <td>{position.price ? `${position.price.source} · ${position.price.reference_date ? dateLabel(position.price.reference_date) : "—"} · v${position.price.version}` : copy.priceUnavailable}</td>
                  <td>{position.price ? `${position.price.quality} · ${position.price.freshness === "stale" ? copy.stalePrice : copy.freshPrice}` : copy.priceUnavailable}</td>
                </tr>)}
              </tbody>
            </table>
          </div>
          <div className="page-actions">
            <Link className="button-link" href={`${portfolioPath(selectedId, "activity")}#transaction-form`}>
              {dashboard.positions.length === 0 && isZeroDecimal(dashboard.cash) ? copy.recordDeposit : copy.recordTransaction}
            </Link>
            <Link className="text-link" href={portfolioPath(selectedId, "activity")}>{copy.viewActivity}</Link>
            <Link className="text-link" href={portfolioPath(selectedId, "returns")}>{copy.explainReturns}</Link>
            <Link className="text-link" href={portfolioPath(selectedId, "simulation")}>{copy.simulateTrade}</Link>
          </div>
        </article>}

        {selectedId && routeSection === "returns" && <article className="panel returns-panel" aria-busy={selectedLoading}>
          <p className="eyebrow">{copy.syntheticExample}</p>
          <h1 id="returns-heading" tabIndex={-1}>{copy.explainReturns}</h1>
          {attributionExample && <>
            <p className="supporting-copy">{copy.fictionalAttributionNotice}</p>
            <p className="supporting-copy">{copy.attributionMethod}: {attributionExample.method}</p>
            {attributionExample.completeness === "incomplete" && <p className="incomplete-message" role="status">{copy.attributionIncomplete}: {attributionExample.gaps.join(", ")}</p>}
            <div className="metric-grid metric-grid-three">
              <div><span>{copy.openingPortfolioValue}</span><strong>{moneyLabel(attributionExample.opening_portfolio_value, attributionExample.base_currency)}</strong></div>
              <div><span>{copy.closingPortfolioValue}</span><strong>{moneyLabel(attributionExample.closing_portfolio_value, attributionExample.base_currency)}</strong></div>
              <div><span>{copy.investmentGain}</span><strong>{moneyLabel(attributionExample.investment_gain, attributionExample.base_currency)}</strong></div>
            </div>
            <p className="supporting-copy">{copy.externalFlowExplanation}: {moneyLabel(attributionExample.flow_input.value, attributionExample.flow_input.currency)} ({attributionExample.flow_input.timing}). {copy.externalFlowNotGain}</p>
            <div className="table-scroll" role="region" aria-label={copy.attributionComponents} tabIndex={0}>
              <table>
                <caption>{copy.attributionComponents}</caption>
                <thead><tr><th scope="col">{copy.component}</th><th scope="col">{copy.calculation}</th><th scope="col">{copy.amount}</th><th scope="col">{copy.evidence}</th></tr></thead>
                <tbody>
                  <tr><th scope="row">{copy.priceEffect}</th><td>q × (P1 − P0) × FX0</td><td>{moneyLabel(attributionExample.price_effect, attributionExample.base_currency)}</td><td>{attributionExample.start_price.source} v{attributionExample.start_price.version} → {attributionExample.end_price.source} v{attributionExample.end_price.version}</td></tr>
                  <tr><th scope="row">{copy.fxEffect}</th><td>q × P1 × (FX1 − FX0)</td><td>{moneyLabel(attributionExample.fx_effect, attributionExample.base_currency)}</td><td>{attributionExample.start_fx.source} v{attributionExample.start_fx.version} → {attributionExample.end_fx.source} v{attributionExample.end_fx.version}</td></tr>
                  <tr><th scope="row">{copy.feeEffect}</th><td>{copy.feesDeducted}</td><td>{moneyLabel(attributionExample.fee_effect, attributionExample.base_currency)}</td><td>{attributionExample.fee_input.source}</td></tr>
                  <tr><th scope="row">{copy.incomeEffect}</th><td>{copy.explicitIncomeAssumption}</td><td>{moneyLabel(attributionExample.income_effect, attributionExample.base_currency)}</td><td>{attributionExample.income_input.source}</td></tr>
                  <tr><th scope="row">{copy.investmentGain}</th><td>{copy.additiveNetGain}</td><td>{moneyLabel(attributionExample.investment_gain, attributionExample.base_currency)}</td><td>{copy.investmentGainExcludesFlows}</td></tr>
                </tbody>
              </table>
            </div>
            <p className="supporting-copy">{copy.portfolioValueChange}: {moneyLabel(attributionExample.portfolio_value_change, attributionExample.base_currency)} · {copy.externalFlowTotal}: {moneyLabel(attributionExample.external_flow_total, attributionExample.base_currency)} · {copy.quantity}: {attributionExample.quantity}</p>
            <p className="supporting-copy">{copy.fxDirection}: USD/BRL {attributionExample.start_fx.value} and {attributionExample.end_fx.value} mean BRL per USD.</p>
            {attributionExample.missing_fx_example.investment_gain === null && <div className="incomplete-message" role="status">
              <strong>{copy.missingFxExample}</strong>
              <p>{copy.missingFxWithholdsGain} ({attributionExample.missing_fx_example.gaps.join(", ")}).</p>
            </div>}
          </>}
        </article>}

        {selectedId && routeSection === "simulation" && <article className="panel simulation-panel" aria-busy={selectedLoading || simulationSubmitting || Boolean(simulationJob && ["queued", "processing"].includes(simulationJob.status))}>
          <p className="eyebrow">{copy.simulation}</p>
          <h1 id="simulation-heading" tabIndex={-1}>{copy.simulateTrade}</h1>
          <p className="supporting-copy">{copy.simulationFrozenInputs}</p>
          {selectedLoading && <p className="loading" role="status">{copy.loading}</p>}
          {dashboard && <p className="supporting-copy">{copy.currentPortfolioRevision}: {dashboard.portfolio.version} · {copy.cash}: {moneyLabel(dashboard.cash, currency)}</p>}
          <form className="stack-form" aria-labelledby="simulation-heading" onSubmit={createSimulation}>
            <label htmlFor="simulation-kind">{copy.entryType}</label>
            <select id="simulation-kind" name="kind" defaultValue="purchase" required>
              <option value="purchase">{copy.purchase}</option>
              <option value="sale">{copy.sale}</option>
            </select>
            <label htmlFor="simulation-instrument">{copy.instrument}</label>
            <select id="simulation-instrument" name="instrument" defaultValue={assets.find((asset) => asset.currency === currency)?.symbol ?? ""} required disabled={!assets.some((asset) => asset.currency === currency)}>
              {assets.filter((asset) => asset.currency === currency).map((asset) => <option key={asset.symbol} value={asset.symbol}>{asset.symbol} · {asset.name} · {asset.currency}</option>)}
            </select>
            {!assets.some((asset) => asset.currency === currency) && <span className="field-help">{copy.noSimulationAssets}</span>}
            <label htmlFor="simulation-quantity">{copy.quantity}</label>
            <input id="simulation-quantity" name="quantity" type="text" inputMode="decimal" required placeholder="1" />
            <label htmlFor="simulation-fees">{copy.fees}</label>
            <input id="simulation-fees" name="fees" type="text" inputMode="decimal" defaultValue="0" required />
            <p className="field-help">{copy.simulationFeeHelp}</p>
            <button type="submit" disabled={simulationSubmitting || selectedLoading || !assets.some((asset) => asset.currency === currency)}>{simulationSubmitting ? copy.simulationSubmitting : copy.runSimulation}</button>
          </form>
          {routeSimulationJobId && <section className="simulation-result" aria-labelledby="simulation-result-heading">
            <h2 id="simulation-result-heading">{copy.simulationResult}</h2>
            {!simulationJob && <p className="loading" role="status">{copy.simulationPreparing}</p>}
            {simulationJob && <>
              <p role="status">{simulationJob.status === "queued" ? copy.simulationPreparing : simulationJob.status === "processing" ? copy.simulationProcessing : `${copy.simulationStatus}: ${simulationJob.status}`}</p>
              {simulationJob.failure_code && <p role="alert" className="error-message">{simulationJob.failure_code}</p>}
              {simulationJob.result && <>
                <p className={simulationJob.result.outcome === "accepted" ? "success-message" : simulationJob.result.outcome === "rejected" ? "error-message" : "incomplete-message"} role="status">{simulationJob.result.explanation}</p>
                {simulationJob.result.rule_code && <p className="supporting-copy">{copy.simulationRule}: {simulationJob.result.rule_code}</p>}
                <div className="metric-grid metric-grid-three">
                  <div><span>{copy.cashBefore}</span><strong>{moneyLabel(simulationJob.result.cash_before, simulationJob.result.currency)}</strong></div>
                  <div><span>{copy.cashAfter}</span><strong>{moneyLabel(simulationJob.result.cash_after, simulationJob.result.currency)}</strong></div>
                  <div><span>{copy.fees}</span><strong>{moneyLabel(simulationJob.result.fees, simulationJob.result.currency)}</strong></div>
                </div>
                <div className="table-scroll" role="region" aria-label={copy.simulationPositionChanges} tabIndex={0}>
                  <table>
                    <caption>{copy.simulationPositionChanges}</caption>
                    <thead><tr><th scope="col">{copy.metric}</th><th scope="col">{copy.before}</th><th scope="col">{copy.after}</th></tr></thead>
                    <tbody>
                      <tr><th scope="row">{copy.quantity}</th><td>{simulationJob.result.quantity_before}</td><td>{simulationJob.result.quantity_after ?? "—"}</td></tr>
                      <tr><th scope="row">{copy.unitPrice}</th><td>{moneyLabel(simulationJob.result.unit_price, simulationJob.result.currency, 10)}</td><td>—</td></tr>
                      <tr><th scope="row">{copy.tradeValue}</th><td>—</td><td>{moneyLabel(simulationJob.result.gross_value, simulationJob.result.currency)}</td></tr>
                      <tr><th scope="row">{copy.positionValue}</th><td>{moneyLabel(simulationJob.result.position_value_before, simulationJob.result.currency)}</td><td>{moneyLabel(simulationJob.result.position_value_after, simulationJob.result.currency)}</td></tr>
                      <tr><th scope="row">{copy.portfolioValue}</th><td>{moneyLabel(simulationJob.result.portfolio_value_before, simulationJob.result.currency)}</td><td>{moneyLabel(simulationJob.result.portfolio_value_after, simulationJob.result.currency)}</td></tr>
                    </tbody>
                  </table>
                </div>
                <div className="table-scroll" role="region" aria-label={copy.simulationConcentration} tabIndex={0}>
                  <table>
                    <caption>{copy.simulationConcentration}</caption>
                    <thead><tr><th scope="col">{copy.instrument}</th><th scope="col">{copy.before}</th><th scope="col">{copy.after}</th></tr></thead>
                    <tbody>{[...new Set([...Object.keys(simulationJob.result!.concentration_before), ...Object.keys(simulationJob.result!.concentration_after)])].map((symbol) => (
                      <tr key={symbol}><th scope="row">{symbol}</th><td>{simulationJob.result!.concentration_before[symbol] ?? "0.00000000"}%</td><td>{simulationJob.result!.concentration_after[symbol] ?? "0.00000000"}%</td></tr>
                    ))}</tbody>
                  </table>
                </div>
                <p className="supporting-copy">{copy.simulationRunId}: {simulationJob.id}</p>
                {simulationJob.replay_of && simulationJob.status === "completed" && <p role="status" className={simulationJob.result_matches_replay ? "success-message" : "incomplete-message"}>{simulationJob.result_matches_replay ? copy.simulationReplayMatched : copy.simulationReplayMismatch}</p>}
                {simulationJob.status === "completed" && <button type="button" disabled={simulationSubmitting} onClick={() => void replaySimulation()}>{copy.repeatSimulationInputs}</button>}
                {simulationJob.status === "completed" && <button type="button" disabled={reportSubmitting} onClick={() => void createReportFor(simulationJob.id)}>{reportSubmitting ? copy.reportSubmitting : copy.generateReport}</button>}
              </>}
            </>}
          </section>}
        </article>}

        {selectedId && routeSection === "reports" && <article className="panel report-panel" aria-busy={selectedLoading || reportSubmitting || Boolean(reportJob && ["queued", "processing"].includes(reportJob.status))}>
          <p className="eyebrow">{copy.reports}</p>
          <h1 id="reports-heading" tabIndex={-1}>{copy.scenarioReport}</h1>
          <p className="supporting-copy">{copy.reportScope}</p>
          {!routeReportJobId && <p><Link className="text-link" href={portfolioPath(selectedId, "simulation")}>{copy.openSimulation}</Link></p>}
          {routeReportJobId && !reportJob && reportDetailLoading && <p className="loading" role="status">{copy.reportPreparing}</p>}
          {reportDetailError && <div role="alert" className="error-message"><p>{copy.reportStatusUnavailable}</p><button type="button" onClick={() => {
            setReportDetailError(false);
            setReportDetailLoading(true);
            setReportReloadKey((value) => value + 1);
          }}>{copy.retry}</button></div>}
          {reportJob && <section className="report-result" aria-labelledby="report-status-heading">
            <h2 id="report-status-heading">{copy.reportStatus}</h2>
            <p role="status">{reportJob.status === "queued" ? copy.reportPreparing : reportJob.status === "processing" ? copy.reportProcessing : reportJob.status === "completed" ? copy.reportReady : reportJob.status === "failed" ? copy.reportFailed : copy.reportExpired}</p>
            {reportJob.failure_code && <p role="alert" className="error-message">{reportJob.failure_code}</p>}
            {reportJob.status === "failed" && <button type="button" disabled={reportSubmitting} onClick={() => void retryReport()}>{reportSubmitting ? copy.reportSubmitting : copy.retryReport}</button>}
            {reportJob.status === "expired" && reportManifest && <button ref={regenerateReportButtonRef} type="button" disabled={reportSubmitting} onClick={() => void createReportFor(reportManifest.manifest.source_simulation_id)}>{reportSubmitting ? copy.reportSubmitting : copy.regenerateReport}</button>}
              {reportJob.status === "completed" && reportManifest && <>
              <p><button ref={reportDownloadButtonRef} className="text-link" type="button" aria-disabled={reportDownloading} aria-busy={reportDownloading} onClick={() => void downloadReport()}>{reportDownloading ? copy.reportDownloading : copy.downloadReport}</button></p>
              {reportDownloadErrorFor === reportJob.id && <p role="alert" className="error-message">{copy.reportDownloadFailed}</p>}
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
        </article>}

        {selectedId && routeSection === "activity" && <>
          <article className="panel entry-panel">
            <p className="eyebrow">{copy.activity}</p>
            <h1 id="activity-heading" tabIndex={-1}>{copy.activity}</h1>
            <div id="transaction-form" tabIndex={-1}>
              <h2 id="entry-heading">{copy.recordTransaction}</h2>
              <p id="entry-kind-help" className="supporting-copy">{copy.depositHelp} {copy.tradeHelp}</p>
            </div>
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
              <button type="submit" disabled={entryPending || selectedLoading || !activePortfolio}>{entryPending ? copy.savingEntry : copy.save}</button>
            </form>
          </article>

          <article className="panel history-panel">
            <p className="eyebrow">{copy.ledger}</p>
            <h2 id="activity-table-heading">{copy.completeActivity}</h2>
            <div className="table-scroll" role="region" aria-label={copy.completeActivity} tabIndex={0}>
              <table aria-labelledby="activity-table-heading">
                <thead><tr><th scope="col">{copy.effectiveDate}</th><th scope="col">{copy.entryType}</th><th scope="col">{copy.instrument}</th><th scope="col">{copy.quantity}</th><th scope="col">{copy.cashMovement}</th><th scope="col">{copy.fees}</th><th scope="col">{copy.realizedResult}</th><th scope="col">{copy.source}</th></tr></thead>
                <tbody>
                  {entries.length === 0 && <tr><td colSpan={8}>{copy.noActivity}</td></tr>}
                  {entries.map((entry) => <tr id={`entry-${entry.id}`} key={entry.id} tabIndex={-1}>
                    <td>{dateLabel(entry.effective_at)}</td>
                    <td>{entry.kind}</td>
                    <td>{entry.instrument ?? "—"}</td>
                    <td>{entry.quantity ?? "—"}</td>
                    <td>{moneyLabel(entry.cash_delta, entry.currency)}</td>
                    <td>{moneyLabel(entry.fees, entry.currency)}</td>
                    <td>{entry.kind === "sale" ? moneyLabel(entry.realized_pnl, entry.currency) : "—"}</td>
                    <td>{entry.source}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>
          </article>
        </>}

        {selectedId && routeSection === "imports" && !routeImportBatchId && <article className="panel import-panel">
          <p className="eyebrow">Statements</p>
          <h1 id="import-heading" tabIndex={-1}>{copy.uploadCsv}</h1>
          <p className="supporting-copy">{copy.importHelp}</p>
          <form className="stack-form" aria-labelledby="import-heading" onSubmit={createPreview}>
            <label htmlFor="csv-file">{copy.csvFile}</label>
            <input id="csv-file" name="file" type="file" accept=".csv,text/csv" required aria-invalid={csvFileError ? true : undefined} aria-describedby={csvFileError ? "csv-file-error" : undefined} onChange={() => {
              importPreviewRequest.current += 1;
              setCsvFileError("");
              setError("");
            }} />
            {csvFileError && <span id="csv-file-error" className="field-error">{csvFileError}</span>}
            <input type="hidden" name="mapping_version" value="canonical-csv-v1" />
            <button type="submit" disabled={selectedLoading}>{copy.preview}</button>
          </form>
          <section className="import-history" aria-labelledby="import-history-heading">
            <h2 id="import-history-heading">{copy.importHistory}</h2>
            {importHistoryLoading && <p role="status">{copy.loadingHistory}</p>}
            {importHistoryError && <button type="button" onClick={() => setImportHistoryReloadKey((value) => value + 1)}>{copy.retry}</button>}
            {!importHistoryLoading && !importHistoryError && importHistory.length === 0 && <p>{copy.noImportHistory}</p>}
            {importHistory.length > 0 && <>
              <ul className="import-history-list">
                {importHistory.map((batch) => <li key={batch.id}>
                  <div>
                    <strong>{batch.status}</strong>
                    <p>{dateLabel(batch.created_at, true)} · {copy.baseRevision} {batch.base_version} · {batch.row_count} {copy.rows}</p>
                    <p>{copy.acceptedRows}: {batch.accepted_count} · {copy.rejectedRows}: {batch.rejected_count} · {copy.pendingRows}: {batch.pending_count}</p>
                  </div>
                  <Link className="text-link" href={`${portfolioPath(selectedId, "imports")}/${encodeURIComponent(batch.id)}`}>{copy.openImportBatch}</Link>
                </li>)}
              </ul>
              <div className="import-history-pagination" aria-label={copy.importHistoryPagination}>
                <button type="button" disabled={importHistoryLoading || importHistoryOffset === 0} onClick={() => setImportHistoryOffset((offset) => Math.max(0, offset - 25))}>{copy.previousPage}</button>
                <span>{copy.page} {Math.floor(importHistoryOffset / 25) + 1} {copy.of} {Math.max(1, Math.ceil(importHistoryTotal / 25))}</span>
                <button type="button" disabled={importHistoryLoading || importHistoryOffset + 25 >= importHistoryTotal} onClick={() => setImportHistoryOffset((offset) => offset + 25)}>{copy.nextPage}</button>
              </div>
            </>}
          </section>
        </article>}

        {selectedId && routeSection === "imports" && routeImportBatchId && <article className="panel import-panel import-detail-panel">
          <p className="eyebrow">Statements</p>
          <h1 id="import-heading" tabIndex={-1}>{copy.importDetails}</h1>
          {importDetailLoading && (preview?.id !== routeImportBatchId || preview.portfolio_id !== selectedId) && <p role="status">{copy.loadingBatch}</p>}
          {preview?.id === routeImportBatchId && preview.portfolio_id === selectedId && <>
            <p className="import-state" role="status" aria-live="polite">
              <strong>{copy.importStatus}:</strong> {preview.status} · {preview.row_count} rows · {copy.baseRevision} {preview.base_version}
            </p>
            <div className="import-summary" role="group" aria-label={copy.importResults}>
              <span>{copy.acceptedRows}: {preview.rows.filter((row) => row.status === "accepted").length}</span>
              <span>{copy.rejectedRows}: {preview.rows.filter((row) => row.status === "rejected").length}</span>
              <span>{copy.pendingRows}: {preview.rows.filter((row) => row.status === "pending").length}</span>
              <span>{copy.duplicateRows}: {preview.rows.filter((row) => row.errors?.some((message) => /duplicate/i.test(message))).length}</span>
            </div>
            <div className="table-scroll" role="region" aria-label={copy.importRows} tabIndex={0} aria-busy={importDetailLoading || ["queued", "processing"].includes(preview.status)}>
              <table>
                <caption>{copy.importRows}</caption>
                <thead><tr><th scope="col">{copy.row}</th><th scope="col">{copy.externalId}</th><th scope="col">{copy.entryType}</th><th scope="col">{copy.effectiveDate}</th><th scope="col">{copy.amount}</th><th scope="col">{copy.instrument}</th><th scope="col">{copy.quantity}</th><th scope="col">{copy.unitPrice}</th><th scope="col">{copy.fees}</th><th scope="col">{copy.rowOutcome}</th></tr></thead>
                <tbody>{preview.rows.map((row, index) => {
                  const payload = row.payload as unknown as Record<string, string | null | undefined> | undefined;
                  const rowCurrency = payload?.currency ?? currency;
                  return <tr key={row.id ?? row.source_line ?? index}>
                    <th scope="row">{row.source_line ?? index + 2}</th>
                    <td>{row.external_id ?? "—"}</td>
                    <td>{payload?.kind ?? "—"}</td>
                    <td>{payload?.effective_at ? dateLabel(payload.effective_at, true) : "—"}</td>
                    <td>{payload?.amount ? moneyLabel(payload.amount, rowCurrency) : "—"}</td>
                    <td>{payload?.instrument ?? "—"}</td>
                    <td>{payload?.quantity ?? "—"}</td>
                    <td>{payload?.unit_price ? moneyLabel(payload.unit_price, rowCurrency, 8) : "—"}</td>
                    <td>{payload?.fees ? moneyLabel(payload.fees, rowCurrency) : "—"}</td>
                    <td><strong>{row.status ?? "pending"}</strong>{row.errors?.length ? <ul className="row-validation-errors">{row.errors.map((message, messageIndex) => <li key={`${message}-${messageIndex}`}>{message}</li>)}</ul> : null}</td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
            <div className="page-actions">
              {preview.can_confirm && <button type="button" disabled={selectedLoading} onClick={confirmPreview}>{copy.confirm}</button>}
              {preview.can_resume && <button type="button" disabled={selectedLoading} onClick={resumePreview}>{copy.resume}</button>}
              <Link className="text-link" href={portfolioPath(selectedId, "imports")}>{copy.uploadAnother}</Link>
            </div>
          </>}
        </article>}

        {selectedId && routeSection === "reconciliation" && <article className="panel reconciliation-panel">
            <p className="eyebrow">Cash control</p>
            <h1 id="reconciliation-heading" tabIndex={-1}>{copy.reconcile}</h1>
            <div className="metric-grid reconciliation-metrics">
              <div><span>{copy.currentLedgerCash}</span><strong>{moneyLabel(dashboard?.cash, currency)}</strong></div>
            </div>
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
            <p><Link className="text-link" href={portfolioPath(selectedId, "returns")}>{copy.explainReturns}</Link></p>
            {reconciliations.length > 0 && <div className="reconciliation-history">
              <h2>{copy.history}</h2>
              <ul>{[...reconciliations].reverse().map((record) => <li key={record.id}>
                <div>
                  <strong>{dateLabel(record.as_of)}</strong>
                  <p>{copy.ledgerBalance}: {moneyLabel(record.ledger_balance, record.currency)} · {copy.statementBalance}: {moneyLabel(record.statement_balance, record.currency)}</p>
                  <p>{copy.difference}: {moneyLabel(record.difference, record.currency)} · {copy.tolerance}: {moneyLabel(record.tolerance, record.currency)} · {copy.revision}: {record.portfolio_version}</p>
                  <p role="status">{record.adjustment_entry_id ? copy.adjustmentRecorded : staleReconciliationIds.has(record.id) || dashboard?.portfolio.version !== record.portfolio_version ? copy.reconciliationOutdated : isWithinTolerance(record.difference, record.tolerance) ? copy.withinTolerance : copy.outsideTolerance}</p>
                </div>
                {dashboard?.portfolio.version === record.portfolio_version && compareDecimals(record.difference, record.tolerance) === 1 && !record.adjustment_entry_id && !staleReconciliationIds.has(record.id) && <button type="button" onClick={() => void applyFee(record)}>{copy.applyFee}</button>}
                {record.adjustment_entry_id && <Link className="text-link" href={`${portfolioPath(selectedId, "activity")}#entry-${encodeURIComponent(record.adjustment_entry_id)}`}>{copy.viewAdjustmentEntry}</Link>}
              </li>)}</ul>
            </div>}
          </article>}
      </div>
    </section>
  );
}
