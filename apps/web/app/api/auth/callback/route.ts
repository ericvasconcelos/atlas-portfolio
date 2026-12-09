import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  try {
    const upstreamUrl = new URL("/auth/callback", process.env.API_URL ?? "http://localhost:8000");
    upstreamUrl.search = request.nextUrl.search;
    const upstream = await fetch(upstreamUrl, {
      cache: "no-store",
      headers: { cookie: request.headers.get("cookie") ?? "" },
      redirect: "manual",
    });
    const headers = new Headers();
    const location = upstream.headers.get("location");
    const contentType = upstream.headers.get("content-type");
    if (location) headers.set("location", location);
    if (contentType) headers.set("content-type", contentType);
    for (const cookie of upstream.headers.getSetCookie()) headers.append("set-cookie", cookie);

    const body = upstream.status === 303 || upstream.status === 302 || upstream.status === 307 || upstream.status === 308
      ? null
      : await upstream.arrayBuffer();
    return new NextResponse(body, { status: upstream.status, headers });
  } catch {
    return NextResponse.json({ detail: "Identity provider callback failed" }, { status: 502 });
  }
}
