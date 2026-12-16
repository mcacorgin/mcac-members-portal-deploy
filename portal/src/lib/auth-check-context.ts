// What was true of the request when an OAuth check failed.
//
// Auth.js logs "InvalidCheck: state value could not be parsed" when the state
// cookie is missing, expired or unreadable on the provider's return, and says
// nothing else (@auth/core lib/actions/callback/oauth/checks.js:30-55). The
// same line appears for a member whose browser lost the cookie and for a
// program that opened the return address by itself. These few facts tell the
// cases apart.
//
// The caller hands over NAMES only - of cookies and of query parameters - so
// no cookie value, sign-in code or state value can reach the log from here.
//
// Kept free of any Next or next-auth import so a test can load it directly.

type YesNo = "yes" | "no";

type InvalidCheckInput = {
  /** The hostname the visitor asked for: `x-forwarded-host`, else `host`. */
  host: string | null | undefined;
  /** The `user-agent` header. */
  userAgent: string | null | undefined;
  /** The `referer` header. Only its hostname is kept. */
  referrer: string | null | undefined;
  /** The name of every cookie on the request. Never the values. */
  cookieNames: readonly string[];
  /** The name of every query parameter on the request. Never the values. */
  paramNames: readonly string[];
  /** The state cookie name the library reads for this request. */
  stateCookie: string;
  /** The session cookie name the library reads for this request. */
  sessionCookie: string;
};

type InvalidCheckContext = {
  host: string;
  userAgent: string;
  referrerHost: string;
  stateCookie: YesNo;
  sessionCookie: YesNo;
  codeParam: YesNo;
  stateParam: YesNo;
};

const HOST_LIMIT = 255;
const USER_AGENT_LIMIT = 300;

/**
 * Header text is chosen by the caller. Keep printable ASCII only and cap the
 * length, so it cannot start a new log line, colour the terminal or flood
 * the log.
 */
function printable(value: string | null | undefined, limit: number): string {
  const text = value?.trim();
  if (!text) return "none";
  return text.replace(/[^\x20-\x7e]/g, "?").slice(0, limit);
}

function referrerHost(value: string | null | undefined): string {
  if (!value?.trim()) return "none";
  try {
    return printable(new URL(value).host, HOST_LIMIT);
  } catch {
    return "unreadable";
  }
}

function yesNo(value: boolean): YesNo {
  return value ? "yes" : "no";
}

export function invalidCheckContext(
  input: InvalidCheckInput,
): InvalidCheckContext {
  const { cookieNames, paramNames, stateCookie, sessionCookie } = input;
  return {
    host: printable(input.host, HOST_LIMIT),
    userAgent: printable(input.userAgent, USER_AGENT_LIMIT),
    referrerHost: referrerHost(input.referrer),
    stateCookie: yesNo(cookieNames.includes(stateCookie)),
    // The library splits a large session across `<name>.0`, `<name>.1`, ...
    // (@auth/core lib/utils/cookie.js), so either form means "signed in".
    sessionCookie: yesNo(
      cookieNames.some(
        (name) =>
          name === sessionCookie || name.startsWith(`${sessionCookie}.`),
      ),
    ),
    // A real return from the provider carries both. Neither means someone,
    // or something, opened the return address with no sign-in in progress.
    codeParam: yesNo(paramNames.includes("code")),
    stateParam: yesNo(paramNames.includes("state")),
  };
}

/** The one line written to the log, after the library's own error lines. */
export function invalidCheckLogLine(input: InvalidCheckInput): string {
  return `[auth][context] InvalidCheck ${JSON.stringify(invalidCheckContext(input))}`;
}
