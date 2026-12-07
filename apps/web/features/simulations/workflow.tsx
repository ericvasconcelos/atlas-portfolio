"use client";

import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { SimulationDraft } from "./api";

type SimulationWorkflow = {
  draft: SimulationDraft;
  setDraft: Dispatch<SetStateAction<SimulationDraft>>;
};

const SimulationWorkflowContext = createContext<SimulationWorkflow | null>(null);

export function SimulationWorkflowProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState<SimulationDraft>({ kind: "purchase", instrument: "", quantity: "", fees: "0" });

  return (
    <SimulationWorkflowContext.Provider value={{ draft, setDraft }}>
      {children}
    </SimulationWorkflowContext.Provider>
  );
}

export function useSimulationWorkflow() {
  const workflow = useContext(SimulationWorkflowContext);
  if (!workflow) throw new Error("Simulation screens require SimulationWorkflowProvider");
  return workflow;
}
