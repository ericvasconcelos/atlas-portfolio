"use client";

import { createContext, useContext } from "react";
import type { Messages } from "../../shared/i18n/config";
import type { Dashboard } from "./api";

export type PortfolioOverviewData = {
  dashboard: Dashboard | null;
  copy: Messages["app"];
  moneyLabel: (value: string | null | undefined, currency: string, maximumFractionDigits?: number) => string;
  dateLabel: (value: string, includeTime?: boolean) => string;
};

const OverviewDataContext = createContext<PortfolioOverviewData | null>(null);

export const PortfolioOverviewDataProvider = OverviewDataContext.Provider;

export function usePortfolioOverviewData() {
  return useContext(OverviewDataContext);
}
