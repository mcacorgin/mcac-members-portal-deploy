import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import { sessionModeUrl } from "./pooler-url";

// Session mode on the Supabase pooler: transaction mode hangs on pipelined
// queries (supabase/supavisor#1239). See pooler-url.ts.
const connectionString = sessionModeUrl(
  process.env.DATABASE_URL ?? "postgres://localhost:5432/mcac_portal",
);

const globalForDb = globalThis as unknown as {
  pgClient?: ReturnType<typeof postgres>;
};

// Reused serverless instances keep sockets the pooler may have dropped without
// notice; a query on a dead socket waited until the 300 s platform limit.
// Close idle sockets, recycle old ones, and give up fast on a bad connect.
//
// max 4: production connects through Supabase's pooler in session mode, where
// each open connection holds one of the pool's 15 database sessions (the
// default pool size on this compute tier). Four per server instance lets
// three instances (normal traffic plus a deploy overlap) use 12 and leaves
// room for a cron run or a fourth, briefly overlapping instance.
const client =
  globalForDb.pgClient ??
  postgres(connectionString, {
    max: 4,
    idle_timeout: 20,
    max_lifetime: 60 * 5,
    connect_timeout: 10,
  });
if (process.env.NODE_ENV !== "production") globalForDb.pgClient = client;

export const db = drizzle(client, { schema });
export * as tables from "./schema";

export type DbOrTx =
  | typeof db
  | Parameters<Parameters<typeof db.transaction>[0]>[0];
