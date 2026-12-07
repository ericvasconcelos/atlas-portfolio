import { createContext, useContext } from "react";
import type { RefObject } from "react";

export type WorkspaceHeaderPortfolio = {
  id: string;
  name: string;
};

export type WorkspaceHeaderInfo = {
  portfolios: WorkspaceHeaderPortfolio[];
  selectedPortfolioId: string;
  baseCurrency: string;
  choosePortfolioLabel: string;
  baseCurrencyLabel: string;
  openNavigationLabel: string;
  closeNavigationLabel: string;
  navigationOpen: boolean;
  menuButtonRef: RefObject<HTMLButtonElement | null>;
  onSelectPortfolio: (portfolioId: string) => void;
  onOpenNavigation: () => void;
};

const WorkspaceHeaderPublisherContext = createContext<(info: WorkspaceHeaderInfo | null) => void>(() => {});

export const WorkspaceHeaderPublisher = WorkspaceHeaderPublisherContext.Provider;

export function useWorkspaceHeaderPublisher() {
  return useContext(WorkspaceHeaderPublisherContext);
}
