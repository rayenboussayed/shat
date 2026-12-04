import type { mailboxMessages } from "../db/db.ts";

/** One mailbox row as selected from storage. */
export type MailboxMessageRow = typeof mailboxMessages.$inferSelect;

/**
 * Public body fields shared by the mailbox submission and poll responses.
 *
 * The submission response names the row id `messageId` while the poll response
 * names it `id`; both spreads this view under their own id key.
 */
export interface MailboxMessageView {
  /** Device id of the intended recipient. */
  recipientDeviceId: string;
  /** Conversation the envelope was submitted under, if any. */
  conversationId: string | null;
  /** Device id of the submitting sender; null for system-generated rows. */
  senderDeviceId: string | null;
  /** Ciphertext envelope encoded as canonical base64. */
  envelope: string;
  /** Queue time as an ISO-8601 string. */
  enqueuedAt: string;
  /** Expiry time as an ISO-8601 string. */
  expiresAt: string;
  /** Delivery status of the envelope. */
  status: string;
}

/**
 * Maps a stored mailbox row to its public body fields.
 *
 * Serializes the binary envelope to base64 and normalizes both timestamps to
 * ISO-8601 strings, tolerating non-Date values the same way the service paths
 * always did.
 *
 * @param row - Stored mailbox row to present.
 * @returns Public body fields for the row, without the id key.
 */
export function toMailboxMessageView(row: MailboxMessageRow): MailboxMessageView {
  return {
    recipientDeviceId: row.recipientDeviceId,
    conversationId: row.conversationId,
    senderDeviceId: row.senderDeviceId,
    envelope: Buffer.from(row.envelope).toString("base64"),
    enqueuedAt:
      row.enqueuedAt instanceof Date ? row.enqueuedAt.toISOString() : String(row.enqueuedAt),
    expiresAt:
      row.expiresAt instanceof Date ? row.expiresAt.toISOString() : String(row.expiresAt),
    status: row.status,
  };
}
