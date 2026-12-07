"use client";

import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { ImportBatch } from "./api";

type ImportWorkflow = {
  seededBatch: ImportBatch | null;
  setSeededBatch: Dispatch<SetStateAction<ImportBatch | null>>;
  offset: number;
  setOffset: Dispatch<SetStateAction<number>>;
};

const ImportWorkflowContext = createContext<ImportWorkflow | null>(null);

export function ImportWorkflowProvider({ children }: { children: ReactNode }) {
  const [seededBatch, setSeededBatch] = useState<ImportBatch | null>(null);
  const [offset, setOffset] = useState(0);

  return (
    <ImportWorkflowContext.Provider value={{ seededBatch, setSeededBatch, offset, setOffset }}>
      {children}
    </ImportWorkflowContext.Provider>
  );
}

export function useImportWorkflow() {
  const workflow = useContext(ImportWorkflowContext);
  if (!workflow) throw new Error("Import screens require ImportWorkflowProvider");
  return workflow;
}
