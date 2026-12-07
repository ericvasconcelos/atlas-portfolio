import type { components, operations } from "../../../../packages/contracts/src/generated";
import { api, idempotencyKey } from "../../shared/api/client";

export type Reconciliation = components["schemas"]["Reconciliation"];
type ReconciliationList = operations["listReconciliations"]["responses"][200]["content"]["application/json"];
type ReconciliationInput = operations["createReconciliation"]["requestBody"]["content"]["application/json"];

function path(portfolioId: string) {
  return `portfolios/${encodeURIComponent(portfolioId)}/reconciliations`;
}

export function listReconciliations(portfolioId: string): Promise<ReconciliationList> {
  return api(path(portfolioId));
}

export function recordReconciliation(portfolioId: string, csrf: string, body: ReconciliationInput): Promise<Reconciliation> {
  return api(path(portfolioId), { method: "POST", csrf, body });
}

export function recordMissingFee(portfolioId: string, reconciliationId: string, amount: string, csrf: string): Promise<unknown> {
  return api(`${path(portfolioId)}/${encodeURIComponent(reconciliationId)}/adjustments`, {
    method: "POST", csrf, idempotencyKey: idempotencyKey(), body: { amount },
  });
}
