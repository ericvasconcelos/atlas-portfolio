"use client";

import { createContext, useContext } from "react";
import type { components } from "../../../packages/contracts/src/generated";
import type { Dashboard } from "../features/portfolios/api";
import type { Messages } from "../shared/i18n/config";

export type Asset = { symbol: string; name: string; currency: string; quantity_precision: number };

export type RequestScope = {
  isCurrent: () => boolean;
  isSessionCurrent: () => boolean;
};

type ActivePortfolio = {
  portfolio: components["schemas"]["Portfolio"];
  dashboard: Dashboard | null;
  assets: Asset[];
  csrf: string;
  copy: Messages["app"];
  moneyLabel: (value: string | null | undefined, currency: string, maximumFractionDigits?: number) => string;
  dateLabel: (value: string, includeTime?: boolean) => string;
  setError: (message: string, retry?: () => void) => void;
  setNotice: (message: string) => void;
  expireSession: () => void;
  requestScope: () => RequestScope;
  readRevision: number;
  refreshing: boolean;
  refreshPortfolio: (portfolioId: string, options?: { list?: boolean }) => Promise<void>;
};

const ActivePortfolioContext = createContext<ActivePortfolio | null>(null);

export const ActivePortfolioProvider = ActivePortfolioContext.Provider;

export function useActivePortfolio() {
  const context = useContext(ActivePortfolioContext);
  if (!context) throw new Error("Active portfolio context is required");
  return context;
}
