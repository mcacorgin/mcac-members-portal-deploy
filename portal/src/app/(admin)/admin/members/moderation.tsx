import { desc, eq } from "drizzle-orm";
import { db, tables } from "@/db";
import { StatusBadge, Tag } from "@/components/ui";
import type { Viewer } from "@/lib/authz";
import { adminAccessError } from "@/lib/authz";
import { formatDate } from "../../format";
import { RemovePostForm } from "./remove-post-form";

// ADMIN-04 post moderation: recent posts across all types with an
// audit-logged removal action (reason required). Read is self-scoped to the
// already-guarded admin page; removal goes through the posts kernel.

export async function ModerationSection({ admin }: { admin: Viewer }) {
  if (adminAccessError(admin)) return null;

  // One query: the ten posts with their authors' names, not a second read
  // of every user row.
  const posts = await db
    .select({
      id: tables.posts.id,
      type: tables.posts.type,
      title: tables.posts.title,
      status: tables.posts.status,
      removedReason: tables.posts.removedReason,
      createdAt: tables.posts.createdAt,
      authorName: tables.users.name,
    })
    .from(tables.posts)
    .leftJoin(tables.users, eq(tables.users.id, tables.posts.authorId))
    .orderBy(desc(tables.posts.createdAt))
    .limit(10);

  return (
    <section aria-labelledby="moderation-title" className="mt-6">
      <h2
        id="moderation-title"
        className="mb-2 text-sm font-semibold text-ink-secondary"
      >
        Post moderation
      </h2>
      <div className="flex flex-col gap-3">
        {posts.length === 0 ? (
          <p className="text-sm text-ink-muted">No posts yet.</p>
        ) : (
          posts.map((post) => (
            <div
              key={post.id}
              className="rounded-container border border-border bg-surface p-4"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Tag>{post.type}</Tag>
                <strong className="min-w-0 text-sm font-semibold text-ink">
                  {post.title}
                </strong>
                <StatusBadge
                  status={post.status === "removed" ? "rejected" : "approved"}
                >
                  {post.status}
                </StatusBadge>
              </div>
              <p className="mt-1 text-[0.8125rem] text-ink-secondary">
                {post.authorName ?? "Unknown member"} ·{" "}
                {formatDate(post.createdAt)}
              </p>
              {post.status === "removed" ? (
                <p className="mt-2 text-[0.8125rem] text-ink-muted">
                  Removed: {post.removedReason ?? "no reason recorded"}
                </p>
              ) : (
                <RemovePostForm postId={post.id} />
              )}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
