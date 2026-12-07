import type { operations } from "../../../../packages/contracts/src/generated";
import { api } from "../../shared/api/client";

export type AttributionExample = operations["getSyntheticReturnAttributionExample"]["responses"][200]["content"]["application/json"];

export function getAttributionExample(): Promise<AttributionExample> {
  return api("analytics/returns/example");
}
