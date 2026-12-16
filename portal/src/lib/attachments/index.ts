import { db, tables } from "@/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  hasAdminRole,
  memberAccessError,
  sectionEnabledFor,
  type Viewer,
} from "@/lib/authz";
import { ok, err, type ActionResult } from "@/lib/contracts/result";
import { TYPE_CONFIG } from "@/lib/posts/types";
import {
  ALLOWED_ATTACHMENT_MIMES,
  FILE_TOO_LARGE,
  MAX_ATTACHMENT_BYTES,
} from "./limits";
import {
  describeFailure,
  discardObjects,
  writeDefinitelyFailed,
} from "./cleanup";
import { getStorageDriver, makeObjectKey } from "./storage";

// Authorized attachment upload/download (FILE-01, docs/build/attachments.md).
// Object keys are random and never public; every download authorizes first.

const saveAttachmentInputSchema = z.object({
  postId: z.uuid(),
  filename: z.string().min(1).max(255),
  mime: z.enum(ALLOWED_ATTACHMENT_MIMES),
  sizeBytes: z.number().int().min(1).max(MAX_ATTACHMENT_BYTES),
});

export type SaveAttachmentInput = z.input<typeof saveAttachmentInputSchema> & {
  bytes: Uint8Array;
};

type AttachmentRow = typeof tables.attachments.$inferSelect;

function fieldErrorsOf(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.map(String).join(".") || "_";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

export async function saveAttachment(
  viewer: Viewer | null,
  input: SaveAttachmentInput,
): Promise<ActionResult<AttachmentRow>> {
  const accessErr = memberAccessError(viewer);
  if (accessErr) return err(accessErr, "You cannot upload attachments.");
  const v = viewer!;

  const { bytes, ...rest } = input;
  const parsed = saveAttachmentInputSchema.safeParse(rest);
  if (!parsed.success) {
    return err("validation", "Check the highlighted fields.", fieldErrorsOf(parsed.error));
  }
  if (bytes.byteLength === 0) {
    return err("validation", "This file is empty.", {
      sizeBytes: ["This file is empty."],
    });
  }
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    return err("validation", FILE_TOO_LARGE, {
      sizeBytes: [FILE_TOO_LARGE],
    });
  }
  const { postId, filename, mime } = parsed.data;

  const post = await db.query.posts.findFirst({
    where: eq(tables.posts.id, postId),
    columns: { id: true, type: true, status: true, authorId: true },
  });
  if (!post || (post.status === "removed" && !hasAdminRole(v.role))) {
    return err("not_found", "Post not found.");
  }
  if (post.authorId !== v.id && !hasAdminRole(v.role)) {
    return err("forbidden", "Only the post author or an admin can attach files.");
  }
  if (!(await sectionEnabledFor(post.type, v.id))) {
    return err("section_disabled", "This section is not available.");
  }
  if (!TYPE_CONFIG[post.type].capabilities.attachments) {
    return err("forbidden", "Attachments are not available for this post type.");
  }

  const objectKey = makeObjectKey(postId);
  const driver = getStorageDriver();
  await driver.put(objectKey, bytes, mime);
  try {
    const [row] = await db
      .insert(tables.attachments)
      .values({
        postId,
        uploaderId: v.id,
        filename,
        mime,
        sizeBytes: bytes.byteLength,
        objectKey,
      })
      .returning();
    return ok(row);
  } catch (e) {
    // Do not leave an unused object behind, but keep it when the outcome is
    // unknown: the row may exist and point at it.
    if (writeDefinitelyFailed(e)) {
      await discardObjects(driver, postId, [objectKey]);
    }
    throw e;
  }
}

export type StoredFile = Pick<
  typeof tables.attachments.$inferInsert,
  "filename" | "mime" | "sizeBytes" | "objectKey"
>;

/**
 * Store a new post's files before the post exists. All or nothing: the first
 * failure stops the run, removes what was stored, and returns null. The caller
 * writes the rows in the same transaction as the post.
 */
export async function storeFilesForNewPost(
  postId: string,
  files: readonly File[],
): Promise<StoredFile[] | null> {
  if (files.length === 0) return [];
  const driver = getStorageDriver();
  const stored: StoredFile[] = [];
  const keys: string[] = [];
  try {
    for (const file of files) {
      const objectKey = makeObjectKey(postId);
      const bytes = new Uint8Array(await file.arrayBuffer());
      // Listed before the upload: a failed upload may still have stored it.
      keys.push(objectKey);
      await driver.put(objectKey, bytes, file.type);
      stored.push({
        filename: file.name.slice(0, 255),
        mime: file.type,
        sizeBytes: bytes.byteLength,
        objectKey,
      });
    }
    return stored;
  } catch (error) {
    console.error(
      `[attachments] upload failed for new post ${postId}: ${describeFailure(error)}`,
    );
    await discardObjects(driver, postId, keys);
    return null;
  }
}

export type AttachmentDownload = {
  attachment: AttachmentRow;
  stream?: ReadableStream<Uint8Array>;
  signedUrl?: string;
};

export async function getAttachmentForDownload(
  viewer: Viewer | null,
  attachmentId: string,
): Promise<ActionResult<AttachmentDownload>> {
  const accessErr = memberAccessError(viewer);
  if (accessErr) return err(accessErr, "You cannot download attachments.");
  const v = viewer!;

  const [row] = await db
    .select({
      attachment: tables.attachments,
      postType: tables.posts.type,
      postStatus: tables.posts.status,
    })
    .from(tables.attachments)
    .innerJoin(tables.posts, eq(tables.attachments.postId, tables.posts.id))
    .where(eq(tables.attachments.id, attachmentId))
    .limit(1);

  if (!row) return err("not_found", "Attachment not found.");
  if (row.postStatus === "removed" && !hasAdminRole(v.role)) {
    return err("not_found", "Attachment not found.");
  }
  if (!(await sectionEnabledFor(row.postType, v.id))) {
    return err("section_disabled", "This section is not available.");
  }
  if (row.attachment.purgedAt) {
    return err("not_found", "This attachment expired after 60 days.");
  }

  const driver = getStorageDriver();
  if (driver.getSignedUrl) {
    return ok({
      attachment: row.attachment,
      signedUrl: await driver.getSignedUrl(row.attachment.objectKey),
    });
  }
  if (driver.getStream) {
    return ok({
      attachment: row.attachment,
      stream: await driver.getStream(row.attachment.objectKey),
    });
  }
  return err("internal", "Storage driver cannot deliver files.");
}
