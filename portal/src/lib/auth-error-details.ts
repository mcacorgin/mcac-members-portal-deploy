// What the log may say about the cause of an auth error.
//
// Auth.js prints every field of an error's cause after "[auth][details]"
// (@auth/core lib/utils/logger.js:14-17). Some of those fields hold secrets:
//
// - the state value the server expected, when the returned one does not
//   match (oauth4webapi build/index.js:2091);
// - the body of the provider's token response, with its tokens, and the
//   claims of an ID token (oauth4webapi build/index.js:1237, 1260);
// - whatever the provider, or a visitor, put in an error response.
//
// So a value is shown only when it is one of the words written in this code
// base: a provider this portal uses, or a standard OAuth error code. Nothing
// is checked by its shape or its length. Every other field is named, and its
// value never leaves this function.
//
// Kept free of any Next or next-auth import so a test can load it directly.

const OAUTH_ERROR_CODES: ReadonlySet<string> = new Set([
  // RFC 6749, sections 4.1.2.1 and 5.2.
  "access_denied",
  "invalid_client",
  "invalid_grant",
  "invalid_request",
  "invalid_scope",
  "server_error",
  "temporarily_unavailable",
  "unauthorized_client",
  "unsupported_grant_type",
  "unsupported_response_type",
  // OpenID Connect Core, section 3.1.2.6.
  "account_selection_required",
  "consent_required",
  "interaction_required",
  "login_required",
  // The provider's own codes for a member who backed out.
  "unauthorized_scope_error",
  "user_cancelled_authorize",
  "user_cancelled_login",
]);

const NAME_LIMIT = 64;
const NAMES_LIMIT = 20;

export type AuthErrorDetails = {
  provider?: string;
  providerId?: string;
  error?: string;
  /** The names of the fields that were left out. Never their values. */
  omitted?: string[];
};

/** A field name is text from outside too: printable ASCII, and not long. */
function printableName(name: string): string {
  return name.replace(/[^\x20-\x7e]/g, "?").slice(0, NAME_LIMIT);
}

/**
 * The part of an error's details that is safe to log, or null when there is
 * nothing to say.
 *
 * `data` is the cause of the error without its `err` field. `providers` are
 * the provider ids this portal is set up with.
 */
export function authErrorDetails(
  data: Record<string, unknown>,
  providers: readonly string[],
): AuthErrorDetails | null {
  const details: AuthErrorDetails = {};
  const omitted: string[] = [];

  for (const [name, value] of Object.entries(data)) {
    if (
      (name === "provider" || name === "providerId") &&
      typeof value === "string" &&
      providers.includes(value)
    ) {
      details[name] = value;
    } else if (
      name === "error" &&
      typeof value === "string" &&
      OAUTH_ERROR_CODES.has(value)
    ) {
      details.error = value;
    } else {
      omitted.push(printableName(name));
    }
  }

  if (omitted.length > NAMES_LIMIT) {
    const extra = omitted.length - NAMES_LIMIT;
    omitted.length = NAMES_LIMIT;
    omitted.push(`+${extra} more`);
  }
  if (omitted.length > 0) details.omitted = omitted;

  return Object.keys(details).length > 0 ? details : null;
}
