import { db, tables, type DbOrTx } from "@/db";
import { eq, inArray } from "drizzle-orm";
import { cache } from "react";
import { z } from "zod";

// Late-binding config registry (BUILD-PLAN.md). Every pending client decision
// is a key here; changing a decision is a config update, never a code change.

const registry = {
  "brand.goldPresence": z.enum(["restrained", "stronger"]).default("restrained"),
  "auth.emailFallbackEnabled": z.boolean().default(false),
  "contact.defaults.phone": z
    .enum(["visible", "hidden", "admin_only"])
    .default("hidden"),
  "contact.defaults.email": z
    .enum(["visible", "hidden", "admin_only"])
    .default("admin_only"),
  "contact.defaults.linkedin": z
    .enum(["visible", "hidden", "admin_only"])
    .default("visible"),
  "posts.opportunityExpiryDays": z.number().int().min(1).default(60),
  "posts.jobExpiryDays": z.number().int().min(1).default(60),
  "posts.expiryAdminOverridable": z.boolean().default(true),
  // Tracker row 67: one reminder email to applicants sent back for changes.
  // Off until the council approves it; switched on in Admin -> Policy.
  "applications.needsChangesReminderEnabled": z.boolean().default(false),
  // Global section toggles (CONT-04); per-member overrides live in
  // member_section_overrides.
  "sections.opportunity": z.boolean().default(true),
  "sections.job": z.boolean().default(true),
  "sections.knowledge": z.boolean().default(true),
  "sections.event": z.boolean().default(true),
} as const;

export type ConfigKey = keyof typeof registry;
export type ConfigValue<K extends ConfigKey> = z.infer<(typeof registry)[K]>;

/**
 * Every stored config row, read once per render. A page asks for several
 * keys (section toggles, expiry days), and the table holds one row per key,
 * so one query for all of them beats one query per key. React's cache lasts
 * one server render only: nothing is shared across requests or members, and
 * a change shows on the next request. Outside a render (server actions,
 * route handlers, scripts) it does not memoize, so each call reads fresh.
 */
export const storedConfigRows = cache(async () => {
  const rows = await db
    .select({ key: tables.appConfig.key, value: tables.appConfig.value })
    .from(tables.appConfig);
  return new Map<string, unknown>(rows.map((row) => [row.key, row.value]));
});

function parseConfig<K extends ConfigKey>(
  key: K,
  stored: unknown,
): ConfigValue<K> {
  const schema = registry[key];
  const parsed = schema.safeParse(stored);
  return (
    parsed.success ? parsed.data : schema.parse(undefined)
  ) as ConfigValue<K>;
}

export async function getConfig<K extends ConfigKey>(
  key: K,
  dbOrTx: DbOrTx = db,
): Promise<ConfigValue<K>> {
  // A transaction must see its own writes and locks: read through it.
  if (dbOrTx === db) return parseConfig(key, (await storedConfigRows()).get(key));
  const [row] = await dbOrTx
    .select()
    .from(tables.appConfig)
    .where(eq(tables.appConfig.key, key))
    .limit(1);
  return parseConfig(key, row?.value);
}

export async function getConfigs<const K extends readonly ConfigKey[]>(
  keys: K,
  dbOrTx: DbOrTx = db,
): Promise<{ [P in K[number]]: ConfigValue<P> }> {
  const stored =
    dbOrTx === db
      ? await storedConfigRows()
      : new Map<string, unknown>(
          (
            await dbOrTx
              .select({ key: tables.appConfig.key, value: tables.appConfig.value })
              .from(tables.appConfig)
              .where(inArray(tables.appConfig.key, [...keys]))
          ).map((row) => [row.key, row.value]),
        );
  const values: Partial<Record<ConfigKey, unknown>> = {};
  for (const key of keys) values[key] = parseConfig(key, stored.get(key));
  return values as { [P in K[number]]: ConfigValue<P> };
}

export async function setConfig<K extends ConfigKey>(
  key: K,
  value: ConfigValue<K>,
  updatedBy?: string,
  dbOrTx: DbOrTx = db,
): Promise<void> {
  registry[key].parse(value);
  await dbOrTx
    .insert(tables.appConfig)
    .values({ key, value, updatedBy })
    .onConflictDoUpdate({
      target: tables.appConfig.key,
      set: { value, updatedAt: new Date(), updatedBy },
    });
}
