import { and, eq, gt, sql } from "drizzle-orm";
import type { DatabaseService } from "../db/db.ts";
import { mailboxMessages } from "../db/db.ts";

/** Bounds on live queued envelopes held for one recipient device. */
export const MAILBOX_MAX_QUEUED_MESSAGES = 1000;
/** Maximum total size in bytes of live queued envelopes for one recipient device. */
export const MAILBOX_MAX_QUEUED_BYTES = 64 * 1024 * 1024;

/**
 * Reports whether a recipient's live queued usage leaves no room for another envelope.
 *
 * @param count - Number of live queued envelopes already held.
 * @param bytes - Total queued bytes including the candidate envelope.
 * @returns True when either the message-count or the byte bound is reached.
 */
export function exceedsMailboxQuota(count: number, bytes: number): boolean {
  return count >= MAILBOX_MAX_QUEUED_MESSAGES || bytes > MAILBOX_MAX_QUEUED_BYTES;
}

/** Drizzle transaction handle used inside the mailbox submission transaction. */
export type MailboxTransaction = Parameters<
  Parameters<DatabaseService["db"]["transaction"]>[0]
>[0];

/**
 * Sums the recipient's live queued usage inside the submission transaction and
 * reports whether adding another envelope would exceed the mailbox quota.
 *
 * Must run after the advisory lock is held so concurrent submissions cannot
 * both pass the gate on stale usage. The caller in createMessage holds the
 * pg_advisory_xact_lock before invoking this gate.
 *
 * @param tx - Active Drizzle transaction for the submission.
 * @param recipientDeviceId - Device id whose queued usage is measured.
 * @param extraBytes - Byte length of the candidate envelope.
 * @param now - Submission timestamp from the caller; also bounds the live window.
 * @returns True when the quota is exceeded and the submission must be rejected.
 */
export async function checkMailboxQuota(
  tx: MailboxTransaction,
  recipientDeviceId: string,
  extraBytes: number,
  now: Date,
): Promise<boolean> {
  const [usage] = await tx
    .select({
      count: sql<string>`count(*)::text`,
      bytes: sql<string>`coalesce(sum(octet_length(${mailboxMessages.envelope})), 0)::text`,
    })
    .from(mailboxMessages)
    .where(
      and(
        eq(mailboxMessages.recipientDeviceId, recipientDeviceId),
        eq(mailboxMessages.status, "queued"),
        gt(mailboxMessages.expiresAt, now),
      ),
    )
    .limit(1);
  return exceedsMailboxQuota(
    Number(usage?.count ?? 0),
    Number(usage?.bytes ?? 0) + extraBytes,
  );
}
