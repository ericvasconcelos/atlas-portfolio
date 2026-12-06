"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isLocale, localeCookie } from "./config";

export async function changeLocale(formData: FormData) {
  const value = formData.get("locale");
  if (isLocale(value)) {
    (await cookies()).set(localeCookie, value, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  }
  redirect("/");
}
