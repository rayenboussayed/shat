import type { mailboxMessages } from "../db/db.ts";
import { UUID_PATTERN } from "../uuid.ts";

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

/**
 * Opaque keyset cursor for mailbox polling.
 *
 * Encodes the last row of a poll page on the poll ordering keys
 * (`enqueuedAt`, then the row `id` as a tiebreak) so the next page can resume
 * strictly after it. The wire form is base64url of a JSON object and carries
 * no meaning clients should parse; clients treat it as opaque.
 */
export interface MailboxCursor {
  /** Queue time of the last row on the previous page, as an ISO-8601 string. */
  enqueuedAt: string;
  /** Row id of the last row on the previous page. */
  id: string;
}

/** Canonical UUID test shared with the mailbox JSON schemas. */
const CURSOR_ID_PATTERN = UUID_PATTERN;

/** ISO-8601 UTC milliseconds accepted in cursors (always emitted by the encoder). */
const CURSOR_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/**
 * Encodes a poll position as an opaque cursor string.
 *
 * @param enqueuedAt - Queue time of the last row on the page.
 * @param id - Row id of the last row on the page.
 * @returns Opaque cursor to pass back as the `cursor` query parameter.
 */
export function encodeMailboxCursor(enqueuedAt: Date | string, id: string): string {
  const at = enqueuedAt instanceof Date ? enqueuedAt.toISOString() : enqueuedAt;
  return Buffer.from(JSON.stringify({ enqueuedAt: at, id }), "utf8").toString("base64url");
}

/**
 * Narrows an unknown value to a {@link MailboxCursor}.
 *
 * Accepts only objects with exactly the `enqueuedAt` and `id` keys, an
 * ISO-8601 UTC timestamp, and a canonical-UUID id, so malformed or forged
 * payloads fail closed.
 *
 * @param value - The value to inspect.
 * @returns True when the value is a well-formed cursor payload.
 */
export function isMailboxCursorPayload(value: unknown): value is MailboxCursor {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Partial<MailboxCursor> & Record<string, unknown>;
  if (Object.keys(candidate).length !== 2) {
    return false;
  }
  if (typeof candidate.enqueuedAt !== "string" || typeof candidate.id !== "string") {
    return false;
  }
  if (!CURSOR_TIME_PATTERN.test(candidate.enqueuedAt)) {
    return false;
  }
  if (Number.isNaN(Date.parse(candidate.enqueuedAt))) {
    return false;
  }
  return CURSOR_ID_PATTERN.test(candidate.id);
}

/**
 * Decodes and validates an opaque mailbox cursor.
 *
 * Rejects anything that is not base64url of a JSON object with a parseable
 * `enqueuedAt` timestamp and a canonical-UUID `id`, so malformed or forged
 * cursors fail closed to `undefined` and the service can answer 400.
 *
 * @param cursor - Opaque cursor from the `cursor` query parameter.
 * @returns The validated cursor position, or `undefined` when invalid.
 */
export function decodeMailboxCursor(cursor: string): MailboxCursor | undefined {
  if (cursor.length < 8 || cursor.length > 512) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return undefined;
  }
  if (!isMailboxCursorPayload(parsed)) {
    return undefined;
  }
  return { enqueuedAt: parsed.enqueuedAt, id: parsed.id };
}
