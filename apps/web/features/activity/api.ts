import type { components, operations } from "../../../../packages/contracts/src/generated";
import { api, idempotencyKey } from "../../shared/api/client";

export type CreateEntry = components["schemas"]["CreateEntry"];
type EntryList = operations["listEntries"]["responses"][200]["content"]["application/json"];

export function listEntries(portfolioId: string): Promise<EntryList> {
  return api(`portfolios/${encodeURIComponent(portfolioId)}/entries`);
}

export function recordEntry(portfolioId: string, csrf: string, body: CreateEntry): Promise<components["schemas"]["LedgerEntry"]> {
  return api(`portfolios/${encodeURIComponent(portfolioId)}/entries`, {
    method: "POST", csrf, idempotencyKey: idempotencyKey(), body,
  });
}
