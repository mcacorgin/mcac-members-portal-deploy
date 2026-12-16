import type { StorageDriver } from "./storage";

// What to do with stored files when the database write behind them fails.

/** Drizzle wraps the driver's error, so look at the innermost cause. */
function rootError(error: unknown): unknown {
  let current = error;
  while (current instanceof Error && current.cause instanceof Error) {
    current = current.cause;
  }
  return current;
}

/**
 * True only when PostgreSQL itself answered that the write failed. A lost or
 * terminated connection proves nothing: the commit may have gone through and
 * only its reply been lost, so rows may point at the stored files.
 */
export function writeDefinitelyFailed(error: unknown): boolean {
  const root = rootError(error);
  if (!(root instanceof Error) || root.name !== "PostgresError") return false;
  const { code, severity } = root as Error & {
    code?: string;
    severity?: string;
  };
  return (
    severity === "ERROR" &&
    typeof code === "string" &&
    !code.startsWith("08") && // connection exceptions
    code !== "40003" // statement completion unknown
  );
}

/**
 * One safe line for the logs. Storage errors can quote the object key, and
 * Drizzle's own message lists the query values, so neither is logged as is.
 */
export function describeFailure(error: unknown): string {
  const root = rootError(error);
  if (!(root instanceof Error)) return "unknown error";
  const { code } = root as Error & { code?: string };
  const message = root.message.startsWith("Failed query")
    ? "query failed"
    : root.message.replace(
        /(posts\/)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi,
        "[redacted]",
      );
  return [root.name, code, message].filter(Boolean).join(" ");
}

/** Delete stored files nothing points at. Never throws; failures are logged. */
export async function discardObjects(
  driver: Pick<StorageDriver, "delete">,
  postId: string,
  objectKeys: readonly string[],
): Promise<void> {
  for (const key of objectKeys) {
    try {
      await driver.delete(key);
    } catch (error) {
      console.error(
        `[attachments] could not delete an unused file for post ${postId}: ${describeFailure(error)}`,
      );
    }
  }
}
