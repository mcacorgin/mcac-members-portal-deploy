// Attachment rules shared by the Share form (browser) and the server. No
// server imports here, so the composer can run the same check before upload.

/**
 * Most that one post's files may add up to. The host refuses any request over
 * 4.5 MB, and the files travel in one request with the other form fields, so
 * this cannot go higher. Keep it below `bodySizeLimit` in next.config.ts.
 */
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;
export const MAX_ATTACHMENT_LABEL = "4 MB";
export const MAX_ATTACHMENT_FILES = 10;

/**
 * Most a whole Share request may weigh: files, text and encoding. Must equal
 * `bodySizeLimit` in next.config.ts (a unit test checks it).
 */
export const MAX_REQUEST_BYTES = 4_400_000;
// Allowance for what the encoding adds: boundary and headers around each
// field, and the action's own bookkeeping fields once per request.
const PART_OVERHEAD_BYTES = 512;
const REQUEST_OVERHEAD_BYTES = 8 * 1024;

export const ALLOWED_ATTACHMENT_MIMES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;

export type AttachmentMime = (typeof ALLOWED_ATTACHMENT_MIMES)[number];

export const FILE_TOO_LARGE = `This file is larger than ${MAX_ATTACHMENT_LABEL}. Please pick a smaller file or compress it.`;
export const FILES_TOO_LARGE = `These files are larger than ${MAX_ATTACHMENT_LABEL} in total. Please pick fewer or smaller files, or compress them.`;
export const FILE_EMPTY = "This file is empty. Please pick another file.";
export const POST_TOO_LARGE =
  "This post is too large to send. Please shorten the text or pick smaller files.";
export const TOO_MANY_FILES = `You can attach up to ${MAX_ATTACHMENT_FILES} files. Please pick fewer files.`;
export const FILE_TYPE_NOT_ALLOWED =
  "Use an accepted file type: PDF, PNG, JPEG, WebP, XLSX, or DOCX.";

/**
 * The chosen files. An empty file input still sends one entry with no name and
 * no bytes; a real file that happens to be empty has a name and is kept, so
 * the check below can refuse it.
 */
export function attachmentFiles(formData: FormData): File[] {
  return formData
    .getAll("attachment")
    .filter(
      (value): value is File =>
        value instanceof File && (value.size > 0 || value.name !== ""),
    );
}

/** An upper estimate of the request a form becomes when it is sent. */
export function estimatedRequestBytes(formData: FormData): number {
  const encoder = new TextEncoder();
  const bytes = (text: string) => encoder.encode(text).byteLength;
  let total = REQUEST_OVERHEAD_BYTES;
  for (const [name, value] of formData.entries()) {
    total += PART_OVERHEAD_BYTES + bytes(name);
    total +=
      value instanceof File
        ? value.size + bytes(value.name)
        : // Line breaks are sent as two characters.
          bytes(value.replace(/\r\n|\r|\n/g, "\r\n"));
  }
  return total;
}

/** Check the files, then the whole request, before anything is sent. */
export function shareFormSizeError(formData: FormData): string | null {
  return (
    attachmentFilesError(attachmentFiles(formData)) ??
    (estimatedRequestBytes(formData) > MAX_REQUEST_BYTES
      ? POST_TOO_LARGE
      : null)
  );
}

/** The message to show under the file field, or null when the files are fine. */
export function attachmentFilesError(
  files: readonly { size: number; type: string }[],
): string | null {
  if (files.some((file) => file.size === 0)) return FILE_EMPTY;
  if (files.some((file) => file.size > MAX_ATTACHMENT_BYTES)) {
    return FILE_TOO_LARGE;
  }
  if (
    files.reduce((total, file) => total + file.size, 0) > MAX_ATTACHMENT_BYTES
  ) {
    return FILES_TOO_LARGE;
  }
  if (files.length > MAX_ATTACHMENT_FILES) return TOO_MANY_FILES;
  if (
    files.some(
      (file) =>
        !(ALLOWED_ATTACHMENT_MIMES as readonly string[]).includes(file.type),
    )
  ) {
    return FILE_TYPE_NOT_ALLOWED;
  }
  return null;
}
