import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  try {
    const upstreamUrl = new URL("/auth/login", process.env.API_URL ?? "http://localhost:8000");
    upstreamUrl.search = request.nextUrl.search;
    const upstream = await fetch(upstreamUrl, { cache: "no-store", redirect: "manual" });
    const location = upstream.headers.get("location");
    if (!location) return NextResponse.json({ detail: "Sign-in could not be started" }, { status: 502 });

    const response = NextResponse.redirect(location, upstream.status);
    for (const cookie of upstream.headers.getSetCookie()) response.headers.append("set-cookie", cookie);
    return response;
  } catch {
    return NextResponse.json({ detail: "Identity provider unavailable" }, { status: 503 });
  }
}
