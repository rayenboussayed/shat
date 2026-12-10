import { Injectable } from "@nestjs/common";
import { publicErrorBody } from "../app.filter.ts";
import { decodeCanonicalBase64 } from "../encoding.ts";
import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  eq,
  gt,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { DatabaseService } from "../db/db.ts";
import { deliveryReceipts, mailboxMessages } from "../db/db.ts";
import { checkConversationAccess } from "./access.ts";
import { checkMailboxQuota } from "./quota.ts";
import type { MailboxMessageRow } from "./view.ts";
import { decodeMailboxCursor, encodeMailboxCursor, toMailboxMessageView } from "./view.ts";
import { AuthService } from "../identity/auth.service.ts";
import type { IdentityResult } from "../identity/schemas.ts";
import type {
  MailboxAckBody,
  MailboxAckParams,
  MailboxCreateBody,
  MailboxQuery,
  SessionHeaders,
} from "./schemas.ts";

/** Longest accepted mailbox retention, matching attachment uploads (30 days). */
const MAX_MAILBOX_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Re-exported mailbox quota bounds and predicate (canonical definitions live in quota.ts). */
export {
  exceedsMailboxQuota,
  MAILBOX_MAX_QUEUED_BYTES,
  MAILBOX_MAX_QUEUED_MESSAGES,
} from "./quota.ts";

function parseExpiry(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return date;
}

/** Mailbox submission, polling and acknowledgement. */
@Injectable()
export class MailboxService {
  constructor(
    private readonly database: DatabaseService,
    private readonly auth: AuthService,
  ) {}

  /** Submits a ciphertext envelope for a recipient device. */
  async createMessage(
    headers: SessionHeaders,
    body: MailboxCreateBody,
  ): Promise<IdentityResult> {
    const actor = await this.auth.getAuthenticatedActor(headers);
    if (!actor) {
      return { status: 401, body: publicErrorBody(401) };
    }

    const recipient = await this.auth.getActiveDevice(body.recipientDeviceId);
    if (!recipient) {
      return { status: 404, body: publicErrorBody(404) };
    }

    const envelopeBuffer = decodeCanonicalBase64(body.envelope, 8192);
    if (!envelopeBuffer) {
      return {
        status: 400,
        body: { statusCode: 400, error: "Bad Request", message: "The envelope is invalid" },
      };
    }

    const expiry = parseExpiry(body.expiry);
    const nowMs = Date.now();
    if (
      !expiry ||
      expiry.getTime() <= nowMs ||
      expiry.getTime() > nowMs + MAX_MAILBOX_RETENTION_MS
    ) {
      return {
        status: 400,
        body: { statusCode: 400, error: "Bad Request", message: "The expiry is invalid" },
      };
    }

    const conversationId = body.conversationId;
    if (conversationId) {
      const access = await checkConversationAccess(
        this.database.db,
        conversationId,
        actor.id,
        body.recipientDeviceId,
      );
      if (access === "conversation-missing") {
        return { status: 404, body: publicErrorBody(404) };
      }
      if (access === "sender-not-member" || access === "recipient-not-member") {
        return { status: 403, body: publicErrorBody(403) };
      }
    }

    const messageId = randomUUID();
    const db = this.database.db;
    const now = new Date();

    type MailboxRow = MailboxMessageRow;
    let resultRow: MailboxRow | undefined;
    let quotaExceeded = false;

    await db.transaction(async (transaction) => {
      await transaction.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${body.recipientDeviceId}::text, 0))`,
      );
      const [duplicate] = await transaction
        .select()
        .from(mailboxMessages)
        .where(
          and(
            eq(mailboxMessages.senderDeviceId, actor.id),
            eq(mailboxMessages.recipientDeviceId, body.recipientDeviceId),
            eq(mailboxMessages.envelope, envelopeBuffer),
            conversationId
              ? eq(mailboxMessages.conversationId, conversationId)
              : isNull(mailboxMessages.conversationId),
          ),
        )
        .limit(1);
      if (duplicate) {
        resultRow = duplicate;
        return;
      }

      if (
        await checkMailboxQuota(transaction, body.recipientDeviceId, envelopeBuffer.length, now)
      ) {
        quotaExceeded = true;
        return;
      }

      await transaction.insert(mailboxMessages).values({
        id: messageId,
        recipientDeviceId: body.recipientDeviceId,
        conversationId: conversationId ?? null,
        senderDeviceId: actor.id,
        envelope: envelopeBuffer,
        enqueuedAt: now,
        expiresAt: expiry,
        status: "queued",
        attemptCount: 0,
      });
      resultRow = {
        id: messageId,
        recipientDeviceId: body.recipientDeviceId,
        conversationId: conversationId ?? null,
        senderDeviceId: actor.id,
        envelope: envelopeBuffer,
        enqueuedAt: now,
        expiresAt: expiry,
        status: "queued",
        ackedAt: null,
        attemptCount: 0,
      } as MailboxRow;
    });

    if (quotaExceeded) {
      return { status: 413, body: publicErrorBody(413) };
    }
    if (!resultRow) {
      return { status: 500, body: { statusCode: 500, error: "Internal Server Error", message: "An unexpected error occurred" } };
    }
    const row = resultRow;

    return {
      status: 201,
      body: {
        messageId: row.id,
        ...toMailboxMessageView(row),
      },
    };
  }

  /** Polls queued envelopes for the recipient device. */
  async pollMessages(
    headers: SessionHeaders,
    query: MailboxQuery,
  ): Promise<IdentityResult> {
    const actor = await this.auth.getAuthenticatedActor(headers);
    if (!actor) {
      return { status: 401, body: publicErrorBody(401) };
    }
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
    const db = this.database.db;
    const now = new Date();
    const cursorValue = query.cursor;
    const cursor = cursorValue === undefined ? undefined : decodeMailboxCursor(cursorValue);
    if (cursorValue !== undefined && cursor === undefined) {
      return {
        status: 400,
        body: { statusCode: 400, error: "Bad Request", message: "The cursor is invalid" },
      };
    }
    const predicates = [
      eq(mailboxMessages.recipientDeviceId, actor.id),
      eq(mailboxMessages.status, "queued"),
      gt(mailboxMessages.expiresAt, now),
    ];
    if (cursor !== undefined) {
      predicates.push(
        or(
          gt(mailboxMessages.enqueuedAt, new Date(cursor.enqueuedAt)),
          and(
            eq(mailboxMessages.enqueuedAt, new Date(cursor.enqueuedAt)),
            gt(mailboxMessages.id, cursor.id),
          ),
        )!,
      );
    }
    const rows = await db
      .select()
      .from(mailboxMessages)
      .where(and(...predicates))
      .orderBy(asc(mailboxMessages.enqueuedAt), asc(mailboxMessages.id))
      .limit(limit);

    // The SQL predicate above already excludes expired rows; re-checking here keeps
    // the guarantee explicit and testable when the storage layer returns stale rows.
    const liveRows = rows.filter((row) => {
      const expiresAt =
        row.expiresAt instanceof Date
          ? row.expiresAt.getTime()
          : Date.parse(String(row.expiresAt));
      return expiresAt > now.getTime();
    });

    // Cursor from the last fetched row, not the last live one: rows dropped by
    // the expiry re-check above must not terminate pagination early.
    const lastRow = rows.length === limit ? rows[rows.length - 1] : undefined;

    return {
      status: 200,
      body: {
        messages: liveRows.map((row) => ({
          id: row.id,
          ...toMailboxMessageView(row),
        })),
        nextCursor: lastRow ? encodeMailboxCursor(lastRow.enqueuedAt, lastRow.id) : null,
      },
    };
  }

  /** Acknowledges a mailbox message by the recipient. */
  async ackMessage(
    headers: SessionHeaders,
    params: MailboxAckParams,
    body: MailboxAckBody,
  ): Promise<IdentityResult> {
    const actor = await this.auth.getAuthenticatedActor(headers);
    if (!actor) {
      return { status: 401, body: publicErrorBody(401) };
    }

    const state = body?.state === "read" ? "read" : "delivered";
    const db = this.database.db;
    const now = new Date();

    let receiptId = "";
    let receiptState: string = state;
    let receiptAt = now;
    let messageMissing = false;
    let wrongRecipient = false;

    await db.transaction(async (transaction) => {
      const [message] = await transaction
        .select()
        .from(mailboxMessages)
        .where(eq(mailboxMessages.id, params.id))
        .limit(1)
        .for("update");
      if (!message) {
        messageMissing = true;
        return;
      }
      if (message.recipientDeviceId !== actor.id) {
        wrongRecipient = true;
        return;
      }

      if (message.status !== "acked") {
        await transaction
          .update(mailboxMessages)
          .set({ status: "acked", ackedAt: now })
          .where(eq(mailboxMessages.id, params.id));
      }
      const [existingReceipt] = await transaction
        .select()
        .from(deliveryReceipts)
        .where(eq(deliveryReceipts.messageId, params.id))
        .limit(1);
      let receipt = existingReceipt;
      if (!receipt) {
        const [insertedReceipt] = await transaction
          .insert(deliveryReceipts)
          .values({
            id: randomUUID(),
            messageId: params.id,
            recipientDeviceId: message.recipientDeviceId,
            senderDeviceId: message.senderDeviceId,
            state,
            receiptAt: now,
            metadata: {},
          })
          .onConflictDoNothing({ target: deliveryReceipts.messageId })
          .returning({ id: deliveryReceipts.id });
        if (insertedReceipt) {
          receiptId = insertedReceipt.id;
        } else {
          const [conflictReceipt] = await transaction
            .select()
            .from(deliveryReceipts)
            .where(eq(deliveryReceipts.messageId, params.id))
            .limit(1);
          receipt = conflictReceipt;
        }
      }
      if (receipt) {
        receiptId = receipt.id;
        receiptState = receipt.state;
        receiptAt =
          receipt.receiptAt instanceof Date
            ? receipt.receiptAt
            : new Date(receipt.receiptAt);
        if (receiptState === "delivered" && state === "read") {
          receiptState = "read";
          receiptAt = now;
          await transaction
            .update(deliveryReceipts)
            .set({ state: "read", receiptAt: now })
            .where(eq(deliveryReceipts.id, receipt.id));
        }
      }
    });

    if (messageMissing) {
      return { status: 404, body: publicErrorBody(404) };
    }
    if (wrongRecipient) {
      return { status: 403, body: publicErrorBody(403) };
    }

    if (!receiptId) {
      return { status: 500, body: { statusCode: 500, error: "Internal Server Error", message: "An unexpected error occurred" } };
    }

    return {
      status: 200,
      body: {
        messageId: params.id,
        status: "acked",
        receipt: {
          id: receiptId,
          state: receiptState,
          receiptAt: receiptAt instanceof Date ? receiptAt.toISOString() : String(receiptAt),
        },
      },
    };
  }
}
