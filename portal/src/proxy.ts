import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { canonicalHostRedirect } from "@/lib/canonical-host";

function equal(value: string, expected: string): boolean {
  const left = Buffer.from(value);
  const right = Buffer.from(expected);

  return left.length === right.length && timingSafeEqual(left, right);
}

function credentials(request: NextRequest): [string, string] | null {
  const header = request.headers.get("authorization");
  if (!header?.startsWith("Basic ")) return null;

  try {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    if (separator < 0) return null;
    return [decoded.slice(0, separator), decoded.slice(separator + 1)];
  } catch {
    return null;
  }
}

export function proxy(request: NextRequest) {
  // One address per deployment; the rule and its reasons are in
  // lib/canonical-host.ts. This runs first, before the gate below. "no-store"
  // keeps a browser from remembering the redirect, so the configured address
  // stays free to change.
  const canonical = canonicalHostRedirect({
    // Set by the hosting platform. A preview build is "preview", and a local
    // build has none, so neither ever sends anyone elsewhere.
    vercelEnv: process.env.VERCEL_ENV,
    // AUTH_URL only, with no fall back to NEXTAUTH_URL: the redirect acts
    // only where the address was set on purpose.
    authUrl: process.env.AUTH_URL,
    method: request.method,
    // The same order Auth.js reads them in (@auth/core lib/utils/env.js:81).
    host: request.headers.get("x-forwarded-host") ?? request.headers.get("host"),
    // Next makes a redirect to this address relative, so it must not be the
    // target.
    serverHost: request.nextUrl.host,
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
  });
  if (canonical) {
    return NextResponse.redirect(canonical, {
      status: 308,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const username = process.env.DEV_ACCESS_USERNAME;
  const password = process.env.DEV_ACCESS_PASSWORD;

  // Production does not set these variables, so this gate is dev-only.
  if (!username || !password) return NextResponse.next();

  // Scheduled jobs already use their own rotating bearer secret. Basic auth
  // would overwrite that Authorization header and break the free scheduler.
  if (request.nextUrl.pathname.startsWith("/api/jobs/")) {
    return NextResponse.next();
  }

  // LinkedIn validates its registered callback from outside the browser. The
  // callback itself remains protected by Auth.js OAuth state validation and
  // exposes no application page or member data.
  if (request.nextUrl.pathname === "/api/auth/callback/linkedin") {
    return NextResponse.next();
  }

  const supplied = credentials(request);
  if (
    supplied &&
    equal(supplied[0], username) &&
    equal(supplied[1], password)
  ) {
    return NextResponse.next();
  }

  return new Response("MCAC development environment. Authorization required.", {
    status: 401,
    headers: {
      "Cache-Control": "no-store",
      "WWW-Authenticate": 'Basic realm="MCAC Development", charset="UTF-8"',
    },
  });
}

export const config = {
  matcher: "/:path*",
};
