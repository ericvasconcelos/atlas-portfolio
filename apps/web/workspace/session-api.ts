import type { operations } from "../../../packages/contracts/src/generated";
import { api } from "../shared/api/client";

export type Session = operations["getSession"]["responses"][200]["content"]["application/json"];

export function getSession(): Promise<Session> {
  return api("auth/session");
}

export async function signOut(csrf: string): Promise<void> {
  const response = await fetch("/api/auth/logout", {
    method: "POST",
    headers: { "x-csrf-token": csrf },
  });
  if (!response.ok) throw new Error("logout failed");
}
