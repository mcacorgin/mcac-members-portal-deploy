import { createHash } from "node:crypto";
import {
  MEMBERSHIP_FEE_LABEL,
  PAYMENT_DETAILS,
  PAYMENT_PROOF_CONTACT,
} from "@/lib/membership-fee";
import { and, asc, eq, isNull, lt } from "drizzle-orm";
import { db, tables, type DbOrTx } from "@/db";
import { sendMail } from "@/lib/mail";
import { hasAdminRole } from "@/lib/authz";
import {
  enabledSectionsSentence,
  SECTION_LABELS,
} from "@/lib/notifications/section-labels";
import type { PostTypeName } from "@/lib/posts/types";
import { communicationEmail } from "@/lib/account/preferred-contact-email";
import { sendBackKey } from "@/lib/account/needs-changes-reminder";
import { getConfig } from "@/lib/config";

// Outbox consumer (docs/build/events.md). Producers write in-app notification
// rows transactionally; this worker delivers the matching EMAILS (NOTF-02).
// At-least-once: a crash between sendMail and processedAt can resend an email,
// which is acceptable for this trigger set. Events failing 5 times are parked.

const MAX_ATTEMPTS = 5;

// Same key on every retry of the same mail, so a crash after delivery does not
// send it twice.
// Keyed on the event plus the mail content (to, subject, text). Resend rejects
// a reused key that carries a different payload, so the key must change when
// the payload does: shared addresses or a changed recipient list cannot clash.
export function outboxIdempotencyKey(
  eventId: number,
  mail: { to: string; subject: string; text: string },
): string {
  const h = createHash("sha256")
    .update(JSON.stringify([mail.to.trim().toLowerCase(), mail.subject, mail.text]))
    .digest("hex")
    .slice(0, 32);
  return `outbox-${eventId}-${h}`;
}

type OutboxRow = typeof tables.outboxEvents.$inferSelect;

// Pass the delivery transaction: a nested read on the global pool while the
// transaction holds a connection can stall once every pooled connection is
// held that way (overlapping after() deliveries).
export async function buildOutboxEmails(
  row: OutboxRow,
  dbOrTx: DbOrTx = db,
): Promise<{ to: string; subject: string; text: string }[]> {
  const p = row.payload as Record<string, unknown>;
  const base = process.env.AUTH_URL ?? "http://localhost:3000";

  const userEmail = async (id: string) => {
    const u = await dbOrTx.query.users.findFirst({
      where: eq(tables.users.id, id),
      columns: {
        email: true,
        preferredContactEmail: true,
        preferredContactEmailVerifiedAt: true,
        name: true,
        status: true,
        role: true,
      },
    });
    return u ? { ...u, email: communicationEmail(u) } : null;
  };

  switch (row.name) {
    case "account.payment_due": {
      const u = await userEmail(String(p.userId));
      if (!u) return [];
      const qrLink = PAYMENT_DETAILS.qrImagePath
        ? `QR image: ${new URL(PAYMENT_DETAILS.qrImagePath, base).href}\n`
        : "";
      return [
        {
          to: u.email,
          subject: "Your MCAC application is approved: membership fee due",
          text: `Hello ${u.name},

Your MCAC application is approved. To become a member, pay the membership fee of ${MEMBERSHIP_FEE_LABEL}. Sign in to see how to pay:
${base}/application/payment

Bank transfer details:
Account name: ${PAYMENT_DETAILS.accountName}
Bank: ${PAYMENT_DETAILS.bankName}
Account type: ${PAYMENT_DETAILS.accountType}
Account number: ${PAYMENT_DETAILS.accountNumber}
IFSC: ${PAYMENT_DETAILS.ifsc}
Branch: ${PAYMENT_DETAILS.branch}
UPI ID: ${PAYMENT_DETAILS.upiId}
${qrLink}
After you pay, send the payment screenshot to ${PAYMENT_PROOF_CONTACT.name} on WhatsApp (${PAYMENT_PROOF_CONTACT.whatsapp}) or by email (${PAYMENT_PROOF_CONTACT.email}).

An MCAC administrator confirms your payment and opens your member access.
`,
        },
      ];
    }
    case "account.approved": {
      const u = await userEmail(String(p.userId));
      if (!u) return [];
      if (p.paid === true)
        return [
          {
            to: u.email,
            subject: "MCAC payment received: your membership is active",
            text: `Hello ${u.name},\n\nMCAC has confirmed your payment. Your membership is active. Sign in to enter the portal:\n${base}/home\n`,
          },
        ];
      const sections = Array.isArray(p.enabledSections)
        ? (p.enabledSections as string[])
        : [];
      const sectionLine = enabledSectionsSentence(sections);
      return [
        {
          to: u.email,
          subject: "Your MCAC membership is approved",
          text: `Hello ${u.name},\n\nYour MCAC application is approved. Sign in to enter the portal:\n${base}/home\n\n${sectionLine}\n`,
        },
      ];
    }
    case "account.needs_changes": {
      const u = await userEmail(String(p.userId));
      if (!u) return [];
      return [
        {
          to: u.email,
          subject: "Your MCAC application needs changes",
          text: `Hello ${u.name},\n\nAn administrator reviewed your application and requested changes:\n\n${String(p.reason ?? "")}\n\nSign in to update and resubmit:\n${base}/application/status\n`,
        },
      ];
    }
    case "account.needs_changes_reminder": {
      // Re-check at send time, including every retry: skip if an admin has
      // switched the reminder off since it was queued (the event is then
      // closed without an email, so switching off cancels queued reminders),
      // or if the applicant has since resubmitted, been decided, or been sent
      // back again (a newer send-back has its own reminder).
      if (!(await getConfig("applications.needsChangesReminderEnabled", dbOrTx)))
        return [];
      const u = await dbOrTx.query.users.findFirst({
        where: eq(tables.users.id, String(p.userId)),
        columns: {
          email: true,
          preferredContactEmail: true,
          preferredContactEmailVerifiedAt: true,
          name: true,
          status: true,
          statusReason: true,
          statusChangedAt: true,
        },
      });
      if (
        !u ||
        u.status !== "needs_changes" ||
        !u.statusChangedAt ||
        sendBackKey(u.statusChangedAt) !== String(p.sentBackAt)
      )
        return [];
      return [
        {
          to: communicationEmail(u),
          subject: "Reminder: your MCAC application needs changes",
          text: `Hello ${u.name},\n\nA week ago an MCAC administrator asked for a few changes to your application:\n\n${u.statusReason ?? ""}\n\nYour application stays on hold until you update it. Sign in to update and resubmit:\n${base}/application/status\n\nThis is the only reminder we will send.\n`,
        },
      ];
    }
    case "account.rejected": {
      const u = await userEmail(String(p.userId));
      if (!u) return [];
      return [
        {
          to: u.email,
          subject: "Update on your MCAC application",
          text: `Hello ${u.name},\n\nYour MCAC portal application was not approved.\n\n${String(p.reason ?? "")}\n\nIf you believe this is an error, contact the MCAC office.\n`,
        },
      ];
    }
    case "post.tagged": {
      const ids = (p.taggedUserIds as string[]) ?? [];
      const mails = [];
      for (const id of ids) {
        const u = await userEmail(id);
        if (!u || u.status !== "approved") continue;
        mails.push({
          to: u.email,
          subject: `You were tagged: ${String(p.postTitle ?? "a new post")}`,
          text: `Hello ${u.name},\n\nA member tagged you as relevant to "${String(p.postTitle ?? "")}".\n\nView it here:\n${base}/posts/${String(p.postId)}\n`,
        });
      }
      return mails;
    }
    case "post.comment": {
      const postAuthor = p.postAuthorId ?? p.recipientId;
      const u = postAuthor ? await userEmail(String(postAuthor)) : null;
      if (!u || u.status !== "approved") return [];
      return [
        {
          to: u.email,
          subject: `New comment on: ${String(p.postTitle ?? "your post")}`,
          text: `Hello ${u.name},\n\nA member commented on "${String(p.postTitle ?? "")}".\n\nRead and reply:\n${base}/posts/${String(p.postId)}\n`,
        },
      ];
    }
    case "account.sections_changed": {
      const u = await userEmail(String(p.userId));
      if (!u || u.status !== "approved") return [];
      const label =
        SECTION_LABELS[String(p.section) as PostTypeName] ?? String(p.section);
      const verb = p.enabled ? "enabled" : "disabled";
      return [
        {
          to: u.email,
          subject: "Your MCAC posting access changed",
          text: `Hello ${u.name},\n\nAn admin ${verb} your posting access to the ${label} section.\n`,
        },
      ];
    }
    case "account.application_submitted": {
      // Recipient resolution: the transaction that emits this event fans out
      // one outbox row per approved admin (src/lib/account/registration.ts),
      // with that admin's id embedded in the payload as `adminId` - the same
      // per-recipient-emit shape as account.sections_changed - because the
      // set of approved admins can change over time and a single shared
      // event has no other way to tell this worker who it's for.
      const adminId = typeof p.adminId === "string" ? p.adminId : "";
      if (!adminId) return [];
      const u = await userEmail(adminId);
      // Re-check both role and status at send time: the recipient may have
      // been demoted or de-approved between the transaction that emitted
      // this event and delivery.
      if (!u || !hasAdminRole(u.role) || u.status !== "approved") return [];
      const name =
        typeof p.applicantName === "string" && p.applicantName
          ? p.applicantName
          : "A member";
      const applicantId = String(p.applicantId ?? "");
      const resubmitted = p.resubmitted === true;
      const subject = resubmitted
        ? `Updated application: ${name}`
        : `New MCAC application: ${name}`;
      const text = resubmitted
        ? `Hello ${u.name},\n\n${name} resubmitted their MCAC application with the requested changes.\n\nReview it here:\n${base}/admin/applications/${applicantId}\n`
        : `Hello ${u.name},\n\n${name} submitted a new MCAC application.\n\nReview it here:\n${base}/admin/applications/${applicantId}\n`;
      return [{ to: u.email, subject, text }];
    }
    case "comment.reply": {
      const u = p.parentAuthorId ? await userEmail(String(p.parentAuthorId)) : null;
      if (!u || u.status !== "approved") return [];
      return [
        {
          to: u.email,
          subject: `New reply on: ${String(p.postTitle ?? "a post")}`,
          text: `Hello ${u.name},\n\nA member replied to your comment on "${String(p.postTitle ?? "")}".\n\nRead and reply:\n${base}/posts/${String(p.postId)}\n`,
        },
      ];
    }
    case "comment.mentioned": {
      const ids = Array.isArray(p.mentionedUserIds)
        ? (p.mentionedUserIds as string[])
        : [];
      const mails = [];
      for (const id of ids) {
        const u = await userEmail(id);
        if (!u || u.status !== "approved") continue;
        mails.push({
          to: u.email,
          subject: `You were mentioned: ${String(p.postTitle ?? "a post")}`,
          text: `Hello ${u.name},\n\nA member mentioned you in a comment on "${String(p.postTitle ?? "")}".\n\nRead it here:\n${base}/posts/${String(p.postId)}#comment-${String(p.commentId)}\n`,
        });
      }
      return mails;
    }
    default:
      return [];
  }
}

export async function processOutbox(limit = 200): Promise<{ processed: number; failed: number }> {
  const pending = await db.query.outboxEvents.findMany({
    where: and(
      isNull(tables.outboxEvents.processedAt),
      lt(tables.outboxEvents.attempts, MAX_ATTEMPTS),
    ),
    orderBy: asc(tables.outboxEvents.id),
    limit,
  });

  const totals = { processed: 0, failed: 0 };
  for (const row of pending) {
    const result = await processOutboxEvent(row.id);
    totals.processed += result.processed;
    totals.failed += result.failed;
  }
  return totals;
}

/**
 * Deliver one event immediately while retaining the outbox as the source of
 * truth. The row lock prevents an after-response attempt and the cron worker
 * from sending the same event concurrently. A crash after provider delivery
 * but before processedAt is written can still resend, matching the documented
 * at-least-once contract.
 */
export async function processOutboxEvent(
  eventId: number,
): Promise<{ processed: number; failed: number }> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(tables.outboxEvents)
      .where(
        and(
          eq(tables.outboxEvents.id, eventId),
          isNull(tables.outboxEvents.processedAt),
          lt(tables.outboxEvents.attempts, MAX_ATTEMPTS),
        ),
      )
      .for("update", { skipLocked: true });
    if (!row) return { processed: 0, failed: 0 };

    try {
      const mails = await buildOutboxEmails(row, tx);
      for (const mail of mails) {
        const result = await sendMail({
          ...mail,
          idempotencyKey: outboxIdempotencyKey(row.id, mail),
        });
        if (!result.delivered) {
          throw new Error(`mail delivery failed for event ${row.id} (${row.name})`);
        }
      }
      await tx
        .update(tables.outboxEvents)
        .set({ processedAt: new Date() })
        .where(eq(tables.outboxEvents.id, row.id));
      return { processed: 1, failed: 0 };
    } catch (e) {
      console.error(`[outbox] event ${row.id} (${row.name}) failed`, e);
      await tx
        .update(tables.outboxEvents)
        .set({ attempts: row.attempts + 1 })
        .where(eq(tables.outboxEvents.id, row.id));
      return { processed: 0, failed: 1 };
    }
  });
}
