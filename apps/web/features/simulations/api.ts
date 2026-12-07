import type { components } from "../../../../packages/contracts/src/generated";
import { api, idempotencyKey } from "../../shared/api/client";

type SimulationInput = components["schemas"]["CreateSimulation"];
export type SimulationDraft = Omit<SimulationInput, "valuation_id">;
export type SimulationJob = components["schemas"]["SimulationJob"];

function simulationsPath(portfolioId: string, jobId?: string) {
  const root = `portfolios/${encodeURIComponent(portfolioId)}/simulations`;
  return jobId ? `${root}/${encodeURIComponent(jobId)}` : root;
}

export async function submitSimulation(portfolioId: string, draft: SimulationDraft, csrf: string): Promise<SimulationJob> {
  const asOf = new Date().toISOString();
  const valuationBody: components["schemas"]["CreateValuation"] = { valuation_at: asOf, knowledge_cutoff: asOf };
  const valuation = await api<components["schemas"]["ValuationRun"]>(`portfolios/${encodeURIComponent(portfolioId)}/valuations`, {
    method: "POST",
    csrf,
    body: valuationBody,
  });
  const body: SimulationInput = { ...draft, valuation_id: valuation.id };
  return api(simulationsPath(portfolioId), { method: "POST", csrf, idempotencyKey: idempotencyKey(), body });
}

export function readSimulation(portfolioId: string, jobId: string): Promise<SimulationJob> {
  return api(simulationsPath(portfolioId, jobId));
}

export function replaySimulationJob(portfolioId: string, jobId: string, csrf: string): Promise<SimulationJob> {
  return api(simulationsPath(portfolioId, jobId), { method: "POST", csrf, idempotencyKey: idempotencyKey() });
}
