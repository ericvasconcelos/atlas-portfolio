import type { components, operations } from "../../../../packages/contracts/src/generated";
import { api } from "../../shared/api/client";

export type Dashboard = operations["getDashboard"]["responses"][200]["content"]["application/json"];

export function getDashboard(portfolioId: string): Promise<Dashboard> {
  return api(`portfolios/${encodeURIComponent(portfolioId)}/dashboard`);
}

export type Portfolio = components["schemas"]["Portfolio"];
export type CreatePortfolio = operations["createPortfolio"]["requestBody"]["content"]["application/json"];

export async function listPortfolios(): Promise<Portfolio[]> {
  const result = await api<operations["listPortfolios"]["responses"][200]["content"]["application/json"]>("portfolios");
  return result.items;
}

export function createPortfolio(body: CreatePortfolio, csrf: string): Promise<Portfolio> {
  return api("portfolios", { method: "POST", body, csrf });
}
