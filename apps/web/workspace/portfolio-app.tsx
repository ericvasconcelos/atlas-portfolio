"use client";
import { Alert } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import styles from "./loading.module.css";
import { Card } from "@/shared/ui/card";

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
import { SkeletonFields, SkeletonHeading, SkeletonMetrics, SkeletonTable, skeletonBarClass, skeletonCardBodyClass, skeletonCardClass, skeletonCardHeadingClass } from "../shared/ui/skeleton-compositions";
import { ActivePortfolioProvider, type Asset } from "./active-portfolio";
import { getSession, signOut as endSession, type Session } from "./session-api";
import { useWorkspaceHeaderPublisher, type WorkspaceHeaderInfo } from "./workspace-header-context";

type Copy = Messages["app"];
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

type SkeletonPage = "portfolios" | "overview" | "activity" | "returns" | "simulation" | "reports" | "imports" | "reconciliation";
const loadingCopyByPage: Record<SkeletonPage, keyof Copy> = {
  portfolios: "loadingPortfolios",
  overview: "loadingOverview",
  activity: "loadingActivity",
  returns: "loadingReturns",
  simulation: "loadingSimulation",
  reports: "loadingReports",
  imports: "loadingImports",
  reconciliation: "loadingReconciliation",
};

function PageSkeleton({ page, detail = false }: { page: SkeletonPage; detail?: boolean }) {
  const cardHeading = (
    <div className={skeletonCardHeadingClass}>
      <i className={`${skeletonBarClass} h-2.5 w-[135px]`} />
      <b className={`${skeletonBarClass} h-2 w-14`} />
    </div>
  );
  const listRows = (count: number) => Array.from({ length: count }, (_, index) => (
    <div className="page-skeleton-list-row flex min-h-[46px] items-center gap-3 border-b border-line px-px pb-[11px]" key={index}>
      <i className={`${skeletonBarClass} h-[30px] w-[30px] shrink-0 rounded-full`} />
      <span className={`${skeletonBarClass} h-[9px] w-[min(380px,55%)]`} />
      <b className={`${skeletonBarClass} ml-auto h-2 w-[75px]`} />
    </div>
  ));
  const reportManifest = (count: number) => (
    <div className="page-skeleton-report-manifest grid grid-cols-2 gap-x-[18px] gap-y-[13px] max-[760px]:grid-cols-1">
      {Array.from({ length: count }, (_, index) => (
        <div className="grid gap-2 border-b border-line pb-[11px]" key={index}>
          <i className={`${skeletonBarClass} h-[7px] w-[35%]`} />
          <span className={`${skeletonBarClass} h-[9px] w-[76%]`} />
        </div>
      ))}
    </div>
  );
  const contentCardClass = `${skeletonCardClass} ${skeletonCardBodyClass} page-skeleton-content-card`;
  const formCardClass = `${skeletonCardClass} ${skeletonCardBodyClass} page-skeleton-form-card`;

  return (
    <div className={`page-skeleton ${styles.pageSkeleton}`} data-skeleton-page={page} aria-hidden="true">
      <SkeletonHeading />
      {page === "portfolios" && <>
        <div className="page-skeleton-portfolios grid grid-cols-[5fr_7fr] gap-[14px] max-[760px]:grid-cols-1">
          <div className={formCardClass}>{cardHeading}<SkeletonFields count={2} columns={1} /></div>
          <div className={`${skeletonCardClass} ${skeletonCardBodyClass} page-skeleton-list`}>{cardHeading}{listRows(4)}</div>
        </div>
      </>}
      {page === "overview" && <>
        <SkeletonMetrics />
        <div className={contentCardClass}>{cardHeading}<SkeletonTable rows={5} columns={6} /></div>
      </>}
      {page === "returns" && <>
        <SkeletonMetrics />
        <div className={contentCardClass}>{cardHeading}<SkeletonTable rows={5} columns={4} /></div>
      </>}
      {page === "activity" && <>
        <div className={formCardClass}>{cardHeading}<SkeletonFields count={5} /></div>
        <div className={contentCardClass}>{cardHeading}<SkeletonTable rows={6} columns={8} /></div>
      </>}
      {page === "simulation" && <>
        <div className={formCardClass}>{cardHeading}<SkeletonFields count={4} /></div>
        {detail && <div className={`${contentCardClass} page-skeleton-result`}>{cardHeading}<SkeletonMetrics count={3} columns={2} /><SkeletonTable rows={4} columns={3} /></div>}
      </>}
      {page === "reports" && (detail
        ? <div className={contentCardClass}>{cardHeading}{reportManifest(7)}</div>
        : <div className={`${skeletonCardClass} page-skeleton-report-link grid grid-cols-[1fr_auto] items-center gap-3`}>
            <i className={`${skeletonBarClass} h-2.5 w-[min(360px,70%)]`} />
            <span className={`${skeletonBarClass} col-start-1 row-start-2 h-2 w-[min(560px,95%)]`} />
            <b className={`${skeletonBarClass} col-start-2 row-span-2 row-start-1 h-9 w-[118px] rounded-lg`} />
          </div>)}
      {page === "imports" && (detail
        ? <div className={contentCardClass}><SkeletonMetrics count={4} /><SkeletonTable rows={6} columns={10} /></div>
        : <>
            <div className={formCardClass}>{cardHeading}<SkeletonFields count={1} /></div>
            <div className={contentCardClass}>{cardHeading}<SkeletonTable rows={4} columns={4} /></div>
          </>)}
      {page === "reconciliation" && <>
        <div className={formCardClass}><SkeletonMetrics count={1} /><SkeletonFields count={2} /></div>
        <div className={`${skeletonCardClass} ${skeletonCardBodyClass} page-skeleton-list`}>{listRows(3)}</div>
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

export default function PortfolioApp({ children, copy, hideValues, locale }: { children: ReactNode; copy: Copy; hideValues: boolean; locale: Locale }) {
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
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
  const loadingLabel = copy[loadingCopyByPage[skeletonPage]];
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
  const mobileNavigationPathRef = useRef(pathname);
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

  useEffect(() => {
    if (!mobileNavigationOpen) {
      mobileNavigationPathRef.current = pathname;
      return;
    }
    if (mobileNavigationPathRef.current === pathname) return;
    mobileNavigationPathRef.current = pathname;
    setMobileNavigationOpen(false);
    mobileMenuButtonRef.current?.focus();
  }, [mobileNavigationOpen, pathname]);

  const expireSession = useCallback(() => {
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
    const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.location.replace(`/?return_to=${encodeURIComponent(returnTo)}`);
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
        if (!result.authenticated) {
          active = false;
          const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
          window.location.replace(`/?return_to=${encodeURIComponent(returnTo)}`);
          return;
        }
        setSession(result);
        setCsrf(result.csrf_token);
        return refreshPortfolios();
      })
      .catch(() => {
        if (!active) return;
        active = false;
        const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        window.location.replace(`/?return_to=${encodeURIComponent(returnTo)}`);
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
              ? <Link className="workspace-navigation-link" href={item.href} aria-current={item.active ? "page" : undefined} onClick={() => { const closeMobileMenu = mobileNavigationOpen; setMobileNavigationOpen(false); if (closeMobileMenu) mobileMenuButtonRef.current?.focus(); }}><NavigationIcon name={item.icon} /><span>{item.label}</span></Link>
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
      <Button type="button" className="quiet-button" onClick={signOut} variant="ghost">{copy.signOut}</Button>
    </div>
  );
  const workspaceMessages = (
    <>
      {error && <Alert variant="destructive" className="error-message"><p>{error}</p>{portfolioListError && <Button type="button" onClick={() => void refreshPortfolios()}>{copy.retry}</Button>}{selectedReadError && selectedId && <Button type="button" onClick={() => void refreshSelected(selectedId, true)}>{copy.retry}</Button>}{featureRetry?.path === pathname && <Button type="button" onClick={featureRetry.retry}>{copy.retry}</Button>}</Alert>}
      {notice && <p role="status" className="success-message">{notice}</p>}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{selectedStatus}</p>
    </>
  );
  function renderWorkspace(content: React.ReactNode, busy = false) {
    return (
      <section className={`workspace${mobileNavigationOpen ? " sidebar-open" : ""}`} aria-label={copy.workspace}>
        <Button className="sidebar-backdrop" type="button" aria-label={copy.closeNavigation} tabIndex={mobileNavigationOpen ? 0 : -1} onClick={() => setMobileNavigationOpen(false)} />
        <aside
          ref={mobileSidebarRef}
          id="workspace-sidebar"
          className="workspace-sidebar"
          aria-label={copy.workspaceNavigation}
          role={mobileNavigationOpen ? "dialog" : undefined}
          aria-modal={mobileNavigationOpen ? true : undefined}
        >
          {workspaceNavigation}
          <div className="sidebar-account-area">
            {sidebarAccount}
            <Button ref={mobileCloseButtonRef} className="mobile-sidebar-close" variant="outline" type="button" onClick={() => { setMobileNavigationOpen(false); mobileMenuButtonRef.current?.focus(); }}>{copy.closeNavigation}</Button>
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

  if (loading || !session?.authenticated) {
    return (
      <section className={`loading-layout ${styles.loadingLayout}`} aria-busy="true" aria-label={loadingLabel}>
        <p className="sr-only" role="status">{loadingLabel}</p>
        <aside className="loading-sidebar fixed z-10 top-[70px] bottom-0 left-0 flex w-[246px] flex-col bg-nav-bg px-[13px] pt-5 pb-[14px] max-[980px]:w-[226px] max-[760px]:hidden" aria-hidden="true">
          <div className="loading-navigation-items grid gap-[5px]">
            {Array.from({ length: 7 }, (_, index) => <i className={`flex h-[42px] items-center gap-3 rounded-[7px] px-[10px] ${index === 1 ? "is-current bg-[#ffffff12]" : ""}`} key={index}><b className="h-4 w-4 shrink-0 rounded-[5px] bg-[#ffffff27]" /><span className="h-2 w-[92px] max-w-[68%] rounded-[5px] bg-[#ffffff2b]" /></i>)}
          </div>
          <div className="loading-account mt-auto flex items-center gap-[9px] border-t border-[#ffffff20] px-[2px] pt-[14px]"><i className="h-8 w-8 shrink-0 rounded-full bg-[#ffffff30]" /><span className="h-2 w-[98px] rounded-[5px] bg-[#ffffff2b]" /><b className="ml-auto h-[29px] w-[42px] rounded-[7px] border border-[#ffffff2b]" /></div>
        </aside>
        <div className="loading-main col-start-2 min-w-0 px-[clamp(16px,2.2vw,32px)] pt-[25px] pb-10 max-[760px]:col-start-1 max-[760px]:px-4 max-[760px]:pt-5 max-[760px]:pb-8 max-[520px]:px-3">
          <div className="loading-content mx-auto w-full max-w-[1200px]"><PageSkeleton page={skeletonPage} detail={Boolean(routeImportBatchId || routeReportJobId || routeSimulationJobId)} /></div>
        </div>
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
          <Button render={<Link href="/portfolios" />} className="button-link">{copy.portfolios}</Button>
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
        {!selectedId && <Card as="article" className="panel empty-panel"><h1>{copy.noPortfolio}</h1></Card>}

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
