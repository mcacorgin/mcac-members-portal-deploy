// One address per deployment.
//
// A deployment can answer on more than one hostname: the address people are
// given, and the hostnames the hosting platform adds by itself. Sign-in only
// works on the first. Auth.js builds the provider's return address from
// AUTH_URL (next-auth/lib/env.js:5-11), but the browser stores the OAuth
// state cookie for the hostname it is on. Start a sign-in on any other
// hostname and the return lands where that cookie does not exist, so it fails
// with "InvalidCheck: state value could not be parsed".
//
// So a page asked for on another hostname is sent to the same path on the
// AUTH_URL origin before anything else runs.
//
// The rule is narrow on purpose:
//
// - Only the production deployment of a project redirects: VERCEL_ENV is
//   "production" and AUTH_URL is set. A preview build, a local build and
//   `next dev` never send anyone elsewhere. NEXTAUTH_URL is not read here.
// - Only GET and HEAD. A redirected POST arrives with an Origin header that
//   still names the first hostname, and a Server Action refuses that. Every
//   other method goes through untouched.
// - Some paths answer on every hostname; `answersOnEveryHost` says which.
// - Never to the address the server believes it is on. Next turns a redirect
//   to that address into a relative one (next/dist/server/web/
//   adapter.js:360-364). The browser would then stay on the hostname it is
//   on and be redirected again, without end. On the hosting platform the
//   server's address is the hostname the visitor asked for. Under
//   `next start` it is the port the server listens on.
//
// Kept free of any Next import so a test can load it directly.

type CanonicalHostInput = {
  /** `process.env.VERCEL_ENV`: "production", "preview" or "development". */
  vercelEnv: string | undefined;
  /** `process.env.AUTH_URL`, whatever it is. */
  authUrl: string | undefined;
  /** `request.method`. */
  method: string;
  /** The hostname the visitor asked for: `x-forwarded-host`, else `host`. */
  host: string | null | undefined;
  /** `request.nextUrl.host`: the address the server believes it is on. */
  serverHost: string | null | undefined;
  /** `request.nextUrl.pathname`. */
  pathname: string;
  /** `request.nextUrl.search`: empty, or starting with "?". */
  search: string;
};

/** True for `base` itself and for anything below it. */
function at(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

/**
 * Paths that answer on every hostname.
 *
 * The schedulers and the uptime check call the deployment directly and do
 * not follow a redirect. Sending them elsewhere would stop the jobs and
 * report the site as down.
 *
 * The sign-in library's own routes are not pages. A redirect there would
 * put a one-time sign-in code and the state value into a second request.
 * The provider returns only to the AUTH_URL origin, so a real return never
 * needs one. Asked on any other hostname, the library refuses the request
 * and sends the visitor to the sign-in page on the AUTH_URL origin itself.
 */
function answersOnEveryHost(pathname: string): boolean {
  return (
    pathname.startsWith("/api/jobs/") ||
    at(pathname, "/api/health") ||
    at(pathname, "/api/auth")
  );
}

/** The configured address, or null when there is none worth trusting. */
function configuredAddress(authUrl: string | undefined): URL | null {
  if (!authUrl) return null;
  try {
    const url = new URL(authUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

// Every name for this machine. Next reads them all as "localhost"
// (next/dist/server/web/next-url.js:15-20), so they are one address here too.
const LOOPBACK =
  /^(?:127(?:\.(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)){3}|\[::1\]|localhost)$/;

/**
 * A host in one form, so two of them can be compared: lower case, without the
 * port when it is the default for the scheme, and with every name for this
 * machine written as "localhost".
 */
function hostOf(url: URL): string {
  const name = LOOPBACK.test(url.hostname) ? "localhost" : url.hostname;
  return url.port ? `${name}:${url.port}` : name;
}

/** `hostOf` for a header value. Null unless it is a plain host or host:port. */
function readHost(
  value: string | null | undefined,
  protocol: string,
): string | null {
  // A proxy chain can list several hosts; the first is the one the visitor
  // asked for.
  const first = value?.split(",", 1)[0]?.trim();
  if (!first || /[\s/\\?#@]/.test(first)) return null;
  try {
    const url = new URL(`${protocol}//${first}`);
    return url.hostname ? hostOf(url) : null;
  } catch {
    return null;
  }
}

/**
 * Where to send this request, or null to let it through.
 *
 * Null is the answer whenever there is doubt. The only other answer is an
 * address on the configured origin, so a wrong guess could at worst send the
 * configured hostname to itself for ever; a host that cannot be read
 * therefore never redirects.
 */
export function canonicalHostRedirect(
  input: CanonicalHostInput,
): string | null {
  if (input.vercelEnv !== "production") return null;

  const configured = configuredAddress(input.authUrl);
  if (!configured) return null;

  const method = input.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return null;
  if (answersOnEveryHost(input.pathname)) return null;

  const canonical = hostOf(configured);

  const requested = readHost(input.host, configured.protocol);
  if (!requested || requested === canonical) return null;

  // The server is on the configured address already, whatever the headers
  // say. Next would make this redirect relative, and it would never end.
  const server = readHost(input.serverHost, configured.protocol);
  if (!server || server === canonical) return null;

  // Set the parts on a URL that already has the right origin. Joining strings
  // or resolving the path against a base would let "//other.example" in the
  // path choose the hostname.
  const target = new URL(configured.origin);
  target.pathname = input.pathname;
  target.search = input.search;
  return target.href;
}
