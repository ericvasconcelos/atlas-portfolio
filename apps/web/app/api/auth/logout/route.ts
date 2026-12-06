import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  try {
    const upstream = await fetch(`${process.env.API_URL ?? "http://localhost:8000"}/auth/logout`, {
      method: "POST",
      headers: {
        cookie: request.headers.get("cookie") ?? "",
        "x-csrf-token": request.headers.get("x-csrf-token") ?? "",
      },
      cache: "no-store",
    });
    const response = NextResponse.json(await upstream.json(), { status: upstream.status });
    for (const cookie of upstream.headers.getSetCookie()) response.headers.append("set-cookie", cookie);
    return response;
  } catch {
    return NextResponse.json({ detail: "API unavailable" }, { status: 503 });
  }
}
