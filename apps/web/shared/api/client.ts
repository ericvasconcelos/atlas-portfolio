import type { Messages } from "../i18n/config";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown; idempotencyKey?: string; csrf?: string } = {}): Promise<T> {
  const headers = new Headers();
  if (options.csrf) headers.set("x-csrf-token", options.csrf);
  if (options.idempotencyKey) headers.set("idempotency-key", options.idempotencyKey);
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.body);
  }
  const response = await fetch(`/api/v1/${path}`, { method: options.method ?? "GET", headers, body, cache: "no-store" });
  const raw = await response.text();
  let value: unknown = {};
  try {
    value = raw ? JSON.parse(raw) : {};
  } catch {
    value = {};
  }
  if (!response.ok) {
    const detail = typeof value === "object" && value && "detail" in value && typeof value.detail === "string" ? value.detail : "";
    throw new ApiError(response.status, detail);
  }
  return value as T;
}

export function idempotencyKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

export function localizedError(error: unknown, copy: Messages["app"]) {
  if (error instanceof ApiError && error.status === 401) return copy.sessionExpired;
  if (error instanceof ApiError && error.status >= 500) return copy.serviceUnavailable;
  if (error instanceof ApiError && error.status === 404) return copy.resourceUnavailable;
  if (error instanceof ApiError && /compare balances again/i.test(error.message)) return copy.reconciliationStale;
  if (error instanceof ApiError && /portfolio changed|preview identity/i.test(error.message)) return copy.stalePreview;
  if (error instanceof ApiError && error.status === 409) return copy.conflict;
  return error instanceof ApiError && error.message ? error.message : copy.unknownError;
}
