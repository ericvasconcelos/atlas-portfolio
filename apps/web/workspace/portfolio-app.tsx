"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ImportWorkflowProvider } from "../features/imports/workflow";
import { createPortfolio, getDashboard, listPortfolios, type CreatePortfolio, type Dashboard, type Portfolio } from "../features/portfolios/api";
import { PortfolioIndexProvider } from "../features/portfolios/index";
import { PortfolioOverviewDataProvider } from "../features/portfolios/overview-data";
import { SimulationWorkflowProvider } from "../features/simulations/workflow";
import { api, ApiError, localizedError } from "../shared/api/client";
import type { Locale, Messages } from "../shared/i18n/config";
import { portfolioPath } from "../shared/routes/portfolios";
import { decimalParts, formatDateLabel, formatMoneyLabel } from "../shared/ui/format";
import { SkeletonFields, SkeletonHeading, SkeletonMetrics, SkeletonTable } from "../shared/ui/skeleton";
import { ActivePortfolioProvider, type Asset } from "./active-portfolio";
import { getSession, signOut as endSession, type Session } from "./session-api";
import { useWorkspaceHeaderPublisher, type WorkspaceHeaderInfo } from "./workspace-header-context";

type Copy = Messages["app"];
type Introduction = Pick<Messages, "headline" | "intro" | "environment">;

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

function NavigationIcon({ name }: { name: string }) {
  const shared = { viewBox: "0 0 24 24", "aria-hidden": true as const, fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const paths: Record<string, React.ReactNode> = {
    portfolios: <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M8 8h8M8 12h5" /></>,
    overview: <><rect x="3" y="3" width="8" height="8" rx="2" /><rect x="13" y="3" width="8" height="5" rx="2" /><rect x="13" y="10" width="8" height="11" rx="2" /><rect x="3" y="13" width="8" height="8" rx="2" /></>,
    activity: <path d="M3 12h4l3-8 5 16 3-8h3" />,
    returns: <><path d="m4 17 6-6 4 4 6-7" /><path d="M15 8h5v5" /></>,
    simulation: <><path d="M12 4v16M4 12h16" /></>,
    reports: <><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v6h5M10 14h6M10 18h6" /></>,
    imports: <><path d="M12 16V4m0 0L8 8m4-4 4 4" /><path d="M5 14v6h14v-6" /></>,
    reconciliation: <><path d="M5 12.5 9.5 17 19 7" /><circle cx="12" cy="12" r="9" /></>,
  };
  return <svg className="navigation-icon" {...shared}>{paths[name] ?? paths.overview}</svg>;
}

function WorkspaceMark() {
  return (
    <svg className="atlas-mark" viewBox="0 0 36 36" aria-hidden="true">
      <path d="M18 3 33 30H3L18 3Z" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="m10 23 5-7 4 4 7-9" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="26" cy="11" r="2" fill="currentColor" />
    </svg>
  );
}

type SkeletonPage = "portfolios" | "overview" | "activity" | "returns" | "simulation" | "reports" | "imports" | "reconciliation";

function PageSkeleton({ page, detail = false }: { page: SkeletonPage; detail?: boolean }) {
  return (
    <div className="page-skeleton" data-skeleton-page={page} aria-hidden="true">
      <SkeletonHeading />
      {page === "portfolios" && <>
        <div className="page-skeleton-portfolios">
          <div className="page-skeleton-card page-skeleton-form-card"><div className="page-skeleton-card-heading"><i /><b /></div><SkeletonFields count={2} /></div>
          <div className="page-skeleton-card page-skeleton-list"><div className="page-skeleton-card-heading"><i /><b /></div>
            {Array.from({ length: 4 }, (_, index) => <div className="page-skeleton-list-row" key={index}><i /><span /><b /></div>)}
          </div>
        </div>
      </>}
      {page === "overview" && <>
        <SkeletonMetrics />
        <div className="page-skeleton-card page-skeleton-content-card"><div className="page-skeleton-card-heading"><i /><b /></div><SkeletonTable rows={5} columns={6} /></div>
      </>}
      {page === "returns" && <>
        <SkeletonMetrics />
        <div className="page-skeleton-card page-skeleton-content-card"><div className="page-skeleton-card-heading"><i /><b /></div><SkeletonTable rows={5} columns={4} /></div>
      </>}
      {page === "activity" && <>
        <div className="page-skeleton-card page-skeleton-form-card"><div className="page-skeleton-card-heading"><i /><b /></div><SkeletonFields count={5} /></div>
        <div className="page-skeleton-card page-skeleton-content-card"><div className="page-skeleton-card-heading"><i /><b /></div><SkeletonTable rows={6} columns={8} /></div>
      </>}
      {page === "simulation" && <>
        <div className="page-skeleton-card page-skeleton-form-card"><div className="page-skeleton-card-heading"><i /><b /></div><SkeletonFields count={4} /></div>
        {detail && <div className="page-skeleton-card page-skeleton-content-card page-skeleton-result"><div className="page-skeleton-card-heading"><i /><b /></div><SkeletonMetrics count={3} /><SkeletonTable rows={4} columns={3} /></div>}
      </>}
      {page === "reports" && (detail
        ? <div className="page-skeleton-card page-skeleton-content-card"><div className="page-skeleton-card-heading"><i /><b /></div><div className="page-skeleton-report-manifest">{Array.from({ length: 7 }, (_, index) => <div key={index}><i /><span /></div>)}</div></div>
        : <div className="page-skeleton-card page-skeleton-report-link"><i /><span /><b /></div>)}
      {page === "imports" && (detail
        ? <div className="page-skeleton-card page-skeleton-content-card"><SkeletonMetrics count={4} /><SkeletonTable rows={6} columns={10} /></div>
        : <>
            <div className="page-skeleton-card page-skeleton-form-card"><div className="page-skeleton-card-heading"><i /><b /></div><SkeletonFields count={1} /></div>
            <div className="page-skeleton-card page-skeleton-content-card"><div className="page-skeleton-card-heading"><i /><b /></div><SkeletonTable rows={4} columns={4} /></div>
          </>)}
      {page === "reconciliation" && <>
        <div className="page-skeleton-card page-skeleton-form-card"><SkeletonMetrics count={1} /><SkeletonFields count={2} /></div>
        <div className="page-skeleton-card page-skeleton-list">{Array.from({ length: 3 }, (_, index) => <div className="page-skeleton-list-row" key={index}><i /><span /><b /></div>)}</div>
      </>}
    </div>
  );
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

export default function PortfolioApp({ children, copy, introduction, hideValues, locale }: { children: ReactNode; copy: Copy; introduction: Introduction; hideValues: boolean; locale: Locale }) {
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  const firstPathname = useRef(pathname);
  const routeGeneration = useRef(0);
  if (pathnameRef.current !== pathname) routeGeneration.current += 1;
  pathnameRef.current = pathname;
  const copyRef = useRef(copy);
  copyRef.current = copy;
  const router = useRouter();
  const publishWorkspaceHeader = useWorkspaceHeaderPublisher();
  const routePortfolioId = portfolioIdFromPath(pathname);
  const portfolioListRoute = pathname === "/portfolios";
  const routeSection = sectionFromPath(pathname);
  const routeImportBatchId = importBatchIdFromPath(pathname);
  const routeSimulationJobId = simulationJobIdFromPath(pathname);
  const routeReportJobId = reportJobIdFromPath(pathname);
  const skeletonPage: SkeletonPage = portfolioListRoute ? "portfolios"
    : routeSection === "activity" ? "activity"
    : routeSection === "returns" ? "returns"
    : routeSection === "simulation" ? "simulation"
    : routeSection === "reports" ? "reports"
    : routeSection === "imports" ? "imports"
    : routeSection === "reconciliation" ? "reconciliation"
    : "overview";
  const [session, setSession] = useState<Session | null>(null);
  const [csrf, setCsrf] = useState("");
  const [portfolios, setPortfolios] = useState<Portfolio[]>([]);
  const accessiblePortfolioIds = useRef(new Set<string>());
  const portfolioListRequest = useRef(0);
  const sessionGeneration = useRef(0);
  const [portfolioListReady, setPortfolioListReady] = useState(false);
  const [portfolioListError, setPortfolioListError] = useState(false);
  const [routePortfolioUnavailable, setRoutePortfolioUnavailable] = useState(false);
  const [selectedReadError, setSelectedReadError] = useState(false);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const selectedPortfolioId = useRef("");
  const activePortfolioRequest = useRef(0);
  const focusSignInAfterSignOut = useRef(false);
  const signInHeadingRef = useRef<HTMLHeadingElement>(null);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [readRevision, setReadRevision] = useState(0);
  const [selectedLoading, setSelectedLoading] = useState(false);
  const [completedRead, setCompletedRead] = useState<{ portfolioId: string; section: string } | null>(null);
  const [selectedStatus, setSelectedStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [featureRetry, setFeatureRetry] = useState<{ path: string; retry: () => void } | null>(null);
  const [notice, setNotice] = useState("");
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
  const mobileSidebarRef = useRef<HTMLElement>(null);
  const mobileCloseButtonRef = useRef<HTMLButtonElement>(null);
  const routeSelectionPending = Boolean(
    routePortfolioId
    && !routePortfolioUnavailable
    && (!portfolioListReady || selectedId !== routePortfolioId
      || completedRead?.portfolioId !== routePortfolioId || completedRead.section !== routeSection),
  );

  function moneyLabel(value: string | null | undefined, currencyCode: string, maximumFractionDigits = 8) {
    if (hideValues && value !== null && value !== undefined && decimalParts(value)) return copy.hiddenValueMask;
    return formatMoneyLabel(value, currencyCode, maximumFractionDigits, locale);
  }

  function dateLabel(value: string, includeTime = false) {
    return formatDateLabel(value, includeTime, locale);
  }

  useEffect(() => {
    if (!mobileNavigationOpen) return;
    const sidebar = mobileSidebarRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    mobileCloseButtonRef.current?.focus();

    function handleDrawerKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileNavigationOpen(false);
        mobileMenuButtonRef.current?.focus();
        return;
      }
      if (event.key !== "Tab" || !sidebar) return;
      const focusable = [...sidebar.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), select:not([disabled])")]
        .filter((element) => element.offsetWidth > 0 || element.offsetHeight > 0);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }

    document.addEventListener("keydown", handleDrawerKeyDown);
    return () => {
      document.removeEventListener("keydown", handleDrawerKeyDown);
      if (document.activeElement === document.body) previousFocus?.focus();
    };
  }, [mobileNavigationOpen]);

  const expireSession = useCallback(() => {
    focusSignInAfterSignOut.current = true;
    sessionGeneration.current += 1;
    portfolioListRequest.current += 1;
    setSession({ authenticated: false, csrf_token: "" });
    setCsrf("");
    setPortfolios([]);
    setAssets([]);
    accessiblePortfolioIds.current.clear();
    setPortfolioListReady(false);
    setPortfolioListError(false);
    setRoutePortfolioUnavailable(false);
    selectedPortfolioId.current = "";
    activePortfolioRequest.current += 1;
    setSelectedId("");
    setSelectedLoading(false);
    setCompletedRead(null);
    setSelectedReadError(false);
    setSelectedStatus("");
    setMobileNavigationOpen(false);
    setNotice("");
    setDashboard(null);
  }, []);

  function selectPortfolio(portfolioId: string) {
    if (selectedPortfolioId.current === portfolioId) return;
    activePortfolioRequest.current += 1;
    selectedPortfolioId.current = portfolioId;
    setSelectedId(portfolioId);
    setRoutePortfolioUnavailable(false);
    setDashboard(null);
    setSelectedLoading(Boolean(portfolioId && session?.authenticated));
    setCompletedRead(null);
    setSelectedReadError(false);
    setSelectedStatus(portfolioId ? copy.loading : "");
    setError("");
    setNotice("");
  }

  const refreshPortfolios = useCallback(async () => {
    const requestId = ++portfolioListRequest.current;
    setPortfolioListError(false);
    setError("");
    try {
      const items = await listPortfolios();
      if (requestId !== portfolioListRequest.current) return;
      accessiblePortfolioIds.current = new Set(items.map((portfolio) => portfolio.id));
      setPortfolios(items);
      setPortfolioListReady(true);
    } catch (reason) {
      if (requestId !== portfolioListRequest.current) return;
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      else setPortfolioListError(true);
      setError(localizedError(reason, copyRef.current));
      return;
    }
    try {
      const assetResult = await api<{ items: Asset[] }>("assets");
      if (requestId !== portfolioListRequest.current) return;
      setAssets(assetResult.items);
    } catch (reason) {
      if (requestId !== portfolioListRequest.current) return;
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      setError(localizedError(reason, copyRef.current));
    }
  }, [expireSession]);

  const refreshSelected = useCallback(async (portfolioId: string, announce = false) => {
    if (!portfolioId || selectedPortfolioId.current !== portfolioId || !accessiblePortfolioIds.current.has(portfolioId)) return;
    const requestId = ++activePortfolioRequest.current;
    const isCurrent = () => requestId === activePortfolioRequest.current
      && selectedPortfolioId.current === portfolioId
      && sectionFromPath(pathnameRef.current) === routeSection;
    setSelectedLoading(true);
    setSelectedReadError(false);
    if (announce) setSelectedStatus(copy.loading);
    try {
      const needsDashboard = routeSection === "" || routeSection === "reconciliation" || routeSection === "simulation";
      const nextDashboard = needsDashboard ? await getDashboard(portfolioId) : null;
      if (!isCurrent()) return;
      if (nextDashboard) setDashboard(nextDashboard);
      if (announce) setSelectedStatus(copy.portfolioLoaded);
      setSelectedReadError(false);
    } catch (reason) {
      if (!isCurrent()) return;
      if (reason instanceof ApiError && reason.status === 401) {
        expireSession();
        setError(localizedError(reason, copy));
        return;
      }
      setSelectedReadError(true);
      setError(localizedError(reason, copy));
      setSelectedStatus("");
    } finally {
      if (isCurrent()) {
        setCompletedRead({ portfolioId, section: routeSection });
        setSelectedLoading(false);
      }
    }
  }, [copy, expireSession, routeSection]);

  const refreshSelectedRef = useRef(refreshSelected);
  refreshSelectedRef.current = refreshSelected;

  const requestScope = useCallback(() => {
    const session = sessionGeneration.current;
    const route = routeGeneration.current;
    const portfolioId = selectedPortfolioId.current;
    const isSessionCurrent = () => session === sessionGeneration.current;
    return {
      isSessionCurrent,
      isCurrent: () => isSessionCurrent() && route === routeGeneration.current
        && selectedPortfolioId.current === portfolioId && accessiblePortfolioIds.current.has(portfolioId),
    };
  }, []);

  const refreshPortfolio = useCallback(async (portfolioId: string, options?: { list?: boolean }) => {
    if (selectedPortfolioId.current !== portfolioId || !accessiblePortfolioIds.current.has(portfolioId)) return;
    setReadRevision((revision) => revision + 1);
    await Promise.all([refreshSelectedRef.current(portfolioId), options?.list ? refreshPortfolios() : undefined]);
  }, [refreshPortfolios]);

  const setFeatureError = useCallback((message: string, retry?: () => void) => {
    setError(message);
    setFeatureRetry(retry ? { path: pathnameRef.current, retry } : null);
  }, []);

  useEffect(() => {
    let active = true;
    getSession()
      .then((result) => {
        if (!active) return;
        setSession(result);
        setCsrf(result.csrf_token);
        if (result.authenticated) return refreshPortfolios();
      })
      .catch((reason) => {
        if (!active) return;
        if (reason instanceof ApiError && reason.status === 401) expireSession();
        setError(localizedError(reason, copyRef.current));
      })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [expireSession, refreshPortfolios]);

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
    if (!session?.authenticated || loading || pathname === "/" || !portfolioListReady) return;
    if (routeSelectionPending || (routePortfolioId && !routePortfolioUnavailable && selectedLoading)) return;

    const headingId = routePortfolioUnavailable ? "portfolio-unavailable-heading" : routeHeadingId(pathname);
    const heading = document.getElementById(headingId);
    if (!heading) return;
    const storageKey = "atlas-workspace-route";
    try {
      const previousPathname = window.sessionStorage.getItem(storageKey);
      if (previousPathname === null) {
        const initialPath = firstPathname.current === "/" ? "/portfolios" : firstPathname.current;
        window.sessionStorage.setItem(storageKey, initialPath);
        if (initialPath === pathname) return;
      }
      if (previousPathname === pathname) return;
    } catch {
      // Route focus should not depend on storage being available.
    }
    const frame = window.requestAnimationFrame(() => {
      if (!heading.isConnected || pathnameRef.current !== pathname) return;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start" });
      try {
        window.sessionStorage.setItem(storageKey, pathname);
      } catch {
        // Focus has already moved.
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, pathname, portfolioListReady, routePortfolioId, routePortfolioUnavailable, routeSelectionPending, selectedLoading, session?.authenticated]);

  useEffect(() => {
    if (!session?.authenticated && focusSignInAfterSignOut.current) {
      signInHeadingRef.current?.focus();
      focusSignInAfterSignOut.current = false;
    }
  }, [session?.authenticated]);

  async function submitPortfolio(body: CreatePortfolio): Promise<boolean> {
    const generation = sessionGeneration.current;
    const requestPath = pathnameRef.current;
    setError("");
    setNotice("");
    try {
      const portfolio = await createPortfolio(body, csrf);
      if (sessionGeneration.current !== generation) return false;

      portfolioListRequest.current += 1;
      accessiblePortfolioIds.current.add(portfolio.id);
      setPortfolios((current) => current.some((item) => item.id === portfolio.id) ? current : [...current, portfolio]);
      if (pathnameRef.current === requestPath) {
        selectPortfolio(portfolio.id);
        router.push(portfolioPath(portfolio.id));
        setNotice(copyRef.current.success);
      }
      return true;
    } catch (reason) {
      if (sessionGeneration.current !== generation || pathnameRef.current !== requestPath) return false;
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      setError(localizedError(reason, copyRef.current));
      return false;
    }
  }

  async function signOut() {
    setError("");
    try {
      await endSession(csrf);
      selectPortfolio("");
      expireSession();
    } catch {
      setError(copy.unknownError);
    }
  }

  const navigationPortfolioId = routePortfolioId && accessiblePortfolioIds.current.has(routePortfolioId)
    ? routePortfolioId
    : selectedId;
  const pickerPortfolioId = navigationPortfolioId;
  const activePortfolio = portfolios.find((portfolio) => portfolio.id === pickerPortfolioId);
  const selectHeaderPortfolio = useCallback((portfolioId: string) => {
    if (portfolioId) router.push(portfolioPath(portfolioId));
  }, [router]);
  const openMobileNavigation = useCallback(() => setMobileNavigationOpen(true), []);
  const workspaceHeader = useMemo<WorkspaceHeaderInfo | null>(() => {
    if (!session?.authenticated) return null;
    return {
      portfolios: portfolios.map(({ id, name }) => ({ id, name })),
      selectedPortfolioId: pickerPortfolioId,
      baseCurrency: activePortfolio?.base_currency ?? "",
      choosePortfolioLabel: copy.choosePortfolio,
      baseCurrencyLabel: copy.baseCurrency,
      openNavigationLabel: copy.openNavigation,
      closeNavigationLabel: copy.closeNavigation,
      navigationOpen: mobileNavigationOpen,
      menuButtonRef: mobileMenuButtonRef,
      onSelectPortfolio: selectHeaderPortfolio,
      onOpenNavigation: openMobileNavigation,
    };
  }, [activePortfolio, copy.baseCurrency, copy.choosePortfolio, copy.closeNavigation, copy.openNavigation, mobileNavigationOpen, openMobileNavigation, pickerPortfolioId, portfolios, selectHeaderPortfolio, session?.authenticated]);
  useEffect(() => {
    publishWorkspaceHeader(workspaceHeader);
  }, [publishWorkspaceHeader, workspaceHeader]);
  const navigationItems = [
    { label: copy.portfolios, href: "/portfolios", active: portfolioListRoute, icon: "portfolios" },
    {
      label: copy.overview,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId) : "",
      active: Boolean(selectedId && !routeSection),
      icon: "overview",
    },
    {
      label: copy.activity,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId, "activity") : "",
      active: Boolean(selectedId && routeSection === "activity"),
      icon: "activity",
    },
    {
      label: copy.returns,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId, "returns") : "",
      active: Boolean(selectedId && routeSection === "returns"),
      icon: "returns",
    },
    {
      label: copy.simulation,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId, "simulation") : "",
      active: Boolean(selectedId && routeSection === "simulation"),
      icon: "simulation",
    },
    {
      label: copy.reports,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId, "reports") : "",
      active: Boolean(selectedId && routeSection === "reports"),
      icon: "reports",
    },
    {
      label: copy.imports,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId, "imports") : "",
      active: Boolean(selectedId && routeSection === "imports"),
      icon: "imports",
    },
    {
      label: copy.reconciliationNav,
      href: navigationPortfolioId ? portfolioPath(navigationPortfolioId, "reconciliation") : "",
      active: Boolean(selectedId && routeSection === "reconciliation"),
      icon: "reconciliation",
    },
  ];
  const workspaceNavigation = (
    <nav className="workspace-navigation" aria-label={copy.workspaceNavigation}>
      <ul>
        {navigationItems.map((item) => (
          <li key={item.label}>
            {item.href
              ? <Link className="workspace-navigation-link" href={item.href} aria-current={item.active ? "page" : undefined} onClick={() => setMobileNavigationOpen(false)}><NavigationIcon name={item.icon} /><span>{item.label}</span></Link>
              : <span className="workspace-navigation-link is-disabled" aria-disabled="true"><NavigationIcon name={item.icon} /><span>{item.label}</span></span>}
          </li>
        ))}
      </ul>
    </nav>
  );
  const sidebarAccount = (
    <div className="sidebar-account">
      <div className="account-avatar" aria-hidden="true">{(session?.user?.display_name ?? session?.user?.email ?? "A").slice(0, 1).toUpperCase()}</div>
      <div className="account-details">
        <strong>{copy.signedInAs}</strong>
        <span>{session?.user?.display_name ?? session?.user?.email}</span>
      </div>
      <button type="button" className="quiet-button" onClick={signOut}>{copy.signOut}</button>
    </div>
  );
  const workspaceMessages = (
    <>
      {error && <div role="alert" className="error-message"><p>{error}</p>{portfolioListError && <button type="button" onClick={() => void refreshPortfolios()}>{copy.retry}</button>}{selectedReadError && selectedId && <button type="button" onClick={() => void refreshSelected(selectedId, true)}>{copy.retry}</button>}{featureRetry?.path === pathname && <button type="button" onClick={featureRetry.retry}>{copy.retry}</button>}</div>}
      {notice && <p role="status" className="success-message">{notice}</p>}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{selectedStatus}</p>
    </>
  );
  function renderWorkspace(content: React.ReactNode, busy = false) {
    return (
      <section className={`workspace${mobileNavigationOpen ? " sidebar-open" : ""}`} aria-label={copy.workspace}>
        <button className="sidebar-backdrop" type="button" aria-label={copy.closeNavigation} tabIndex={mobileNavigationOpen ? 0 : -1} onClick={() => setMobileNavigationOpen(false)} />
        <aside
          ref={mobileSidebarRef}
          id="workspace-sidebar"
          className="workspace-sidebar"
          aria-label={copy.workspaceNavigation}
          role={mobileNavigationOpen ? "dialog" : undefined}
          aria-modal={mobileNavigationOpen ? true : undefined}
        >
          <Link className="workspace-brand" href="/portfolios" aria-label={copy.atlasHome} onClick={() => setMobileNavigationOpen(false)}>
            <WorkspaceMark /><span>atlas<span>.</span></span>
          </Link>
          <div className="sidebar-section-label">{copy.workspace}</div>
          {workspaceNavigation}
          <div className="sidebar-account-area">
            {sidebarAccount}
            <button ref={mobileCloseButtonRef} className="mobile-sidebar-close" type="button" onClick={() => { setMobileNavigationOpen(false); mobileMenuButtonRef.current?.focus(); }}>{copy.closeNavigation}</button>
          </div>
        </aside>
        <div className="workspace-main">
          <div className="workspace-content" aria-busy={busy}>
            {!busy && workspaceMessages}
            {content}
          </div>
        </div>
      </section>
    );
  }

  if (loading || (pathname === "/" && session?.authenticated)) {
    return (
      <section className="loading-layout" aria-busy="true" aria-label={copy.loading}>
        <p className="sr-only" role="status">{copy.loading}</p>
        <aside className="loading-sidebar" aria-hidden="true">
          <div className="loading-brand"><WorkspaceMark /></div>
          <span className="loading-sidebar-label" />
          <div className="loading-navigation-items">
            {Array.from({ length: 7 }, (_, index) => <i className={index === 1 ? "is-current" : undefined} key={index}><b /><span /></i>)}
          </div>
          <div className="loading-account"><i /><span /><b /></div>
        </aside>
        <div className="loading-main">
          <div className="loading-content"><PageSkeleton page={skeletonPage} detail={Boolean(routeImportBatchId || routeReportJobId || routeSimulationJobId)} /></div>
        </div>
      </section>
    );
  }
  if (!session?.authenticated) {
    return (
      <section className="signin-card" aria-labelledby="signin-heading">
        <p className="eyebrow">{copy.atlasDemo}</p>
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


  if (portfolioListError && !portfolioListReady) {
    return renderWorkspace(null);
  }

  if (routePortfolioUnavailable) {
    return renderWorkspace(
      <div className="workspace-grid">
        <div className="unavailable-portfolio panel">
          <h1 id="portfolio-unavailable-heading" tabIndex={-1}>{copy.portfolioUnavailable}</h1>
          <Link className="button-link" href="/portfolios">{copy.portfolios}</Link>
        </div>
      </div>,
    );
  }

  if (routeSelectionPending) {
    return renderWorkspace(
      <PageSkeleton page={skeletonPage} detail={Boolean(routeImportBatchId || routeReportJobId || routeSimulationJobId)} />,
      true,
    );
  }

  if (portfolioListRoute) {
    return renderWorkspace(
      <PortfolioIndexProvider value={{ portfolios, copy, busy: selectedLoading, onCreate: submitPortfolio }}>
        {children}
      </PortfolioIndexProvider>,
    );
  }

  return renderWorkspace(
      <div className="workspace-grid" aria-busy={selectedLoading}>
        {!selectedId && <article className="panel empty-panel"><h1>{copy.noPortfolio}</h1></article>}

        {routeSection === "" && (
          <PortfolioOverviewDataProvider value={{ dashboard, copy, moneyLabel, dateLabel }}>
            {children}
          </PortfolioOverviewDataProvider>
        )}

        {activePortfolio && ["activity", "reconciliation", "returns", "imports", "simulation", "reports"].includes(routeSection) && (
          <ActivePortfolioProvider value={{ portfolio: activePortfolio, dashboard, assets, csrf, copy, moneyLabel, dateLabel, setError: setFeatureError, setNotice, expireSession, requestScope, readRevision, refreshing: selectedLoading, refreshPortfolio }}>
            {routeSection === "imports" ? (
              <ImportWorkflowProvider key={activePortfolio.id}>{children}</ImportWorkflowProvider>
            ) : routeSection === "simulation" ? (
              <SimulationWorkflowProvider key={activePortfolio.id}>{children}</SimulationWorkflowProvider>
            ) : children}
          </ActivePortfolioProvider>
        )}
      </div>,
      selectedLoading,
  );
}
