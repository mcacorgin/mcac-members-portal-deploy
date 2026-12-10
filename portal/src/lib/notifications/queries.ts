import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, tables } from "@/db";
import { memberAccessError, type Viewer } from "@/lib/authz";
import { ok, err, type ActionResult } from "@/lib/contracts/result";

// In-app notifications (NOTF-01, HOME-03).

export type NotificationRow = {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  readAt: Date | null;
  createdAt: Date;
};

export async function listNotifications(
  viewer: Viewer | null,
  input: { page?: number; pageSize?: number; unreadFirst?: boolean } = {},
): Promise<ActionResult<{ rows: NotificationRow[]; unread: number }>> {
  const denied = memberAccessError(viewer);
  if (denied) return err(denied, "Member access is required.");
  const page = Math.max(1, input.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, input.pageSize ?? 20));

  // Rows and the unread count in one query: the count rides along as a
  // subquery column, so a page costs one round trip instead of two.
  const unreadOf = (userId: string) =>
    and(
      eq(tables.notifications.userId, userId),
      isNull(tables.notifications.readAt),
    );
  const rows = await db
    .select({
      id: tables.notifications.id,
      type: tables.notifications.type,
      payload: tables.notifications.payload,
      readAt: tables.notifications.readAt,
      createdAt: tables.notifications.createdAt,
      unread: sql<number>`(select count(*)::int from ${tables.notifications} where ${unreadOf(viewer!.id)})`,
    })
    .from(tables.notifications)
    .where(eq(tables.notifications.userId, viewer!.id))
    // The bell tray asks for unread rows first, so an unread row older
    // than newer read ones still reaches the tray and can be cleared.
    .orderBy(
      ...(input.unreadFirst
        ? [
            sql`(${tables.notifications.readAt} is null) desc`,
            desc(tables.notifications.createdAt),
          ]
        : [desc(tables.notifications.createdAt)]),
    )
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  // No rows on page 1 means no notifications at all, so nothing is unread.
  // A page past the end has no row to carry the count: ask for it alone.
  const unread =
    rows[0]?.unread ??
    (page === 1
      ? 0
      : (
          await db
            .select({ unread: sql<number>`count(*)::int` })
            .from(tables.notifications)
            .where(unreadOf(viewer!.id))
        )[0].unread);

  return ok({
    rows: rows.map((r) => ({
      id: r.id,
      type: r.type,
      payload: (r.payload ?? {}) as Record<string, unknown>,
      readAt: r.readAt,
      createdAt: r.createdAt,
    })),
    unread,
  });
}

export async function unreadCount(viewer: Viewer | null): Promise<number> {
  if (memberAccessError(viewer)) return 0;
  const [{ unread }] = await db
    .select({ unread: sql<number>`count(*)::int` })
    .from(tables.notifications)
    .where(
      and(
        eq(tables.notifications.userId, viewer!.id),
        isNull(tables.notifications.readAt),
      ),
    );
  return unread;
}

export async function markNotificationRead(
  viewer: Viewer | null,
  notificationId: string,
): Promise<ActionResult> {
  const denied = memberAccessError(viewer);
  if (denied) return err(denied, "Member access is required.");
  await db
    .update(tables.notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(tables.notifications.id, notificationId),
        eq(tables.notifications.userId, viewer!.id),
        isNull(tables.notifications.readAt),
      ),
    );
  return ok(undefined);
}

export async function dismissNotification(
  viewer: Viewer | null,
  notificationId: string,
): Promise<ActionResult> {
  const denied = memberAccessError(viewer);
  if (denied) return err(denied, "Member access is required.");
  await db
    .delete(tables.notifications)
    .where(
      and(
        eq(tables.notifications.id, notificationId),
        eq(tables.notifications.userId, viewer!.id),
      ),
    );
  return ok(undefined);
}

export async function markAllNotificationsRead(
  viewer: Viewer | null,
): Promise<ActionResult> {
  const denied = memberAccessError(viewer);
  if (denied) return err(denied, "Member access is required.");
  await db
    .update(tables.notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(tables.notifications.userId, viewer!.id),
        isNull(tables.notifications.readAt),
      ),
    );
  return ok(undefined);
}

/**
 * The bell tray shows at most this many rows, so one open marks at most this
 * many read.
 */
export const NOTIFICATION_TRAY_MAX = 20;

const shownIdsSchema = z.array(z.uuid()).min(1).max(NOTIFICATION_TRAY_MAX);

/**
 * Bell tray opened: mark read the unread notifications it showed, by id.
 * Anything it did not show (it arrived after the render, or there was no
 * room) stays unread, so the badge still counts it. `ids` is untrusted: it
 * must be 1-20 notification ids, and only the viewer's own rows change.
 */
export async function markNotificationsReadByIds(
  viewer: Viewer | null,
  ids: unknown,
): Promise<ActionResult> {
  const denied = memberAccessError(viewer);
  if (denied) return err(denied, "Member access is required.");
  const parsed = shownIdsSchema.safeParse(ids);
  if (!parsed.success) {
    return err("validation", "Notification ids are required.");
  }
  await db
    .update(tables.notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(tables.notifications.userId, viewer!.id),
        isNull(tables.notifications.readAt),
        inArray(tables.notifications.id, parsed.data),
      ),
    );
  return ok(undefined);
}
