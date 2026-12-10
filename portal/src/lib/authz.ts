import { db, tables, type DbOrTx } from "@/db";
import { eq, and } from "drizzle-orm";
import { cache } from "react";
import { getConfig, storedConfigRows, type ConfigKey } from "@/lib/config";
import type { ErrorCode } from "@/lib/contracts/result";
import { POST_TYPE_NAMES, type PostTypeName } from "@/lib/posts/types";

// Central authorization API (frozen contract: docs/build/permission-matrix.md).
// EVERY server action and data query authorizes through this module - never
// through middleware or UI checks alone. Pending and restricted accounts fail
// closed here (AUTH-06).

export type Viewer = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: "member" | "admin" | "superadmin";
  status:
    | "pending"
    | "approved"
    | "rejected"
    | "needs_changes"
    | "suspended"
    | "awaiting_payment";
  /** False when the member's profile lacks a profession or a summary. Set
   * only by the session lookup in lib/auth.ts, which reads it in the same
   * query as the user row; the shell shows the profile prompt from it. */
  profileComplete?: boolean;
};

/**
 * Load the viewer FRESH from the database. Session tokens only prove
 * identity; permissions always come from the current row, so approval
 * revocation or suspension takes effect on the next request.
 */
export async function getViewer(userId: string): Promise<Viewer | null> {
  const row = await db.query.users.findFirst({
    where: eq(tables.users.id, userId),
    columns: {
      id: true,
      name: true,
      email: true,
      image: true,
      role: true,
      status: true,
    },
  });
  return row ?? null;
}

/** Null when the viewer may access approved-member content; error code otherwise. */
export function memberAccessError(viewer: Viewer | null): ErrorCode | null {
  if (!viewer) return "unauthorized";
  if (viewer.status === "approved") return null;
  if (viewer.status === "pending") return "pending_approval";
  return "account_restricted";
}

/** Null when the viewer is an approved administrator; error code otherwise. */
export function adminAccessError(viewer: Viewer | null): ErrorCode | null {
  const memberErr = memberAccessError(viewer);
  if (memberErr) return memberErr;
  return hasAdminRole(viewer!.role) ? null : "forbidden";
}

/** Superadmins inherit every administrator permission. */
export function hasAdminRole(role: Viewer["role"]): boolean {
  return role === "admin" || role === "superadmin";
}

// ---------------------------------------------------------------------------
// Account lifecycle state machine (docs/build/state-machines.md)
// ---------------------------------------------------------------------------

export const ACCOUNT_TRANSITIONS: Record<Viewer["status"], Viewer["status"][]> =
  {
    // Approving an application never grants access: the applicant pays the
    // annual fee first, then an admin confirms payment (awaiting_payment ->
    // approved).
    pending: ["awaiting_payment", "rejected", "needs_changes"],
    needs_changes: ["pending", "awaiting_payment", "rejected"],
    rejected: ["pending"], // re-application, admin initiated
    // An existing member moves back to awaiting_payment when a membership
    // year ends or the paid-membership launch resets everyone.
    awaiting_payment: ["approved", "suspended"],
    approved: ["suspended", "awaiting_payment"],
    // Unsuspend returns to approved only while a paid year is running;
    // otherwise it lands on awaiting_payment (see lifecycle.ts).
    suspended: ["approved", "awaiting_payment"],
  };

export function canTransitionAccount(
  from: Viewer["status"],
  to: Viewer["status"],
): boolean {
  return ACCOUNT_TRANSITIONS[from].includes(to);
}

// ---------------------------------------------------------------------------
// Contact-visibility projection (MEMB-02/03, PEOPLE-02)
// ---------------------------------------------------------------------------

type ContactFields = {
  phone: string;
  email: string;
  linkedinUrl: string;
  phoneVisibility: "visible" | "hidden" | "admin_only";
  emailVisibility: "visible" | "hidden" | "admin_only";
  linkedinVisibility: "visible" | "hidden" | "admin_only";
};

export type ProjectedContact = {
  // undefined = viewer is not permitted to see the field at all.
  phone?: string;
  email?: string;
  linkedin?: string;
};

/**
 * Project a member's contact fields for a viewer. Call/WhatsApp/email actions
 * must be derived from this projection only - if a field is undefined the
 * action does not exist for this viewer.
 */
export function projectContact(
  viewer: Viewer,
  subject: ContactFields & { userId: string },
): ProjectedContact {
  const isSelf = viewer.id === subject.userId;
  const isAdmin = hasAdminRole(viewer.role) && viewer.status === "approved";
  const permitted = (vis: ContactFields["phoneVisibility"]) => {
    if (isSelf || isAdmin) return true;
    if (viewer.status !== "approved") return false;
    return vis === "visible";
  };
  return {
    phone:
      permitted(subject.phoneVisibility) && subject.phone
        ? subject.phone
        : undefined,
    email:
      permitted(subject.emailVisibility) && subject.email
        ? subject.email
        : undefined,
    linkedin:
      permitted(subject.linkedinVisibility) && subject.linkedinUrl
        ? subject.linkedinUrl
        : undefined,
  };
}

// ---------------------------------------------------------------------------
// Section availability (CONT-04): global toggle AND per-member override
// ---------------------------------------------------------------------------

export type Section = "opportunity" | "job" | "knowledge" | "event";

export async function sectionEnabledFor(
  section: Section,
  userId: string,
  dbOrTx: DbOrTx = db,
): Promise<boolean> {
  if (dbOrTx === db) {
    return (await enabledSections(userId)).includes(section);
  }
  const globallyEnabled = await getConfig(
    `sections.${section}` as ConfigKey,
    dbOrTx,
  );
  if (!globallyEnabled) return false;
  const [override] = await dbOrTx
    .select()
    .from(tables.memberSectionOverrides)
    .where(
      and(
        eq(tables.memberSectionOverrides.userId, userId),
        eq(tables.memberSectionOverrides.section, section),
      ),
    )
    .limit(1);
  return override ? override.enabled : true;
}

/** Sections effectively enabled for this member (global AND override). */
export async function enabledSections(
  userId: string,
  dbOrTx: DbOrTx = db,
): Promise<PostTypeName[]> {
  if (dbOrTx !== db) {
    const enabled = await Promise.all(
      POST_TYPE_NAMES.map((section) => sectionEnabledFor(section, userId, dbOrTx)),
    );
    return POST_TYPE_NAMES.filter((_, index) => enabled[index]);
  }
  return cachedEnabledSections(userId);
}

const cachedEnabledSections = cache(async (userId: string): Promise<PostTypeName[]> => {
  // Config comes from the per-render read shared with getConfig, so a page
  // that also needs other keys reads app_config once.
  const [global, overrideRows] = await Promise.all([
    storedConfigRows(),
    db
      .select({
        section: tables.memberSectionOverrides.section,
        enabled: tables.memberSectionOverrides.enabled,
      })
      .from(tables.memberSectionOverrides)
      .where(eq(tables.memberSectionOverrides.userId, userId)),
  ]);

  const overrides = new Map(
    overrideRows.map((row) => [row.section, row.enabled]),
  );

  return POST_TYPE_NAMES.filter((section) => {
    const configured = global.get(`sections.${section}`);
    const globallyEnabled =
      typeof configured === "boolean" ? configured : true;
    return globallyEnabled && (overrides.get(section) ?? true);
  });
});
