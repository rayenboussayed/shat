import { base64Schema } from "../encoding.ts";
import { dateTimeResponseSchema } from "../http-schemas.ts";
import { uuidSchema } from "../uuid.ts";

/** Loose base64 string bounds; exact byte lengths are checked in services. */
/** JSON Schema for submitting a ciphertext envelope. */
export const mailboxCreateBodySchema = {
  type: "object",
  properties: {
    recipientDeviceId: uuidSchema,
    conversationId: uuidSchema,
    envelope: base64Schema,
    expiry: { type: "string", format: "date-time" },
  },
  required: ["recipientDeviceId", "envelope", "expiry"],
  additionalProperties: false,
} as const;

/** JSON Schema for polling the mailbox. */
export const mailboxQuerySchema = {
  type: "object",
  properties: {
    limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
    cursor: { type: "string", minLength: 8, maxLength: 512 },
  },
  additionalProperties: false,
} as const;

/** JSON Schema for acknowledging a mailbox message. */
export const mailboxAckParamsSchema = {
  type: "object",
  properties: { id: uuidSchema },
  required: ["id"],
  additionalProperties: false,
} as const;

/** JSON Schema for the acknowledgement body. */
export const mailboxAckBodySchema = {
  type: "object",
  properties: {
    state: { type: "string", enum: ["delivered", "read"] },
  },
  additionalProperties: false,
} as const;

/** JSON Schema for listing delivery receipts. */
export const deliveryReceiptsQuerySchema = {
  type: "object",
  properties: {
    limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
    offset: { type: "integer", minimum: 0, default: 0 },
  },
  additionalProperties: false,
} as const;

/** Validated body for submitting a ciphertext envelope. */
export interface MailboxCreateBody {
  recipientDeviceId: string;
  conversationId?: string;
  envelope: string;
  expiry: string;
}

/** Validated query for polling the mailbox. */
export interface MailboxQuery {
  limit?: number;
  /** Opaque keyset cursor from a previous poll; absent means poll from the head. */
  cursor?: string;
}

/** Validated path parameters for acknowledging a message. */
export interface MailboxAckParams {
  id: string;
}

/** Validated body for acknowledging a message. */
export interface MailboxAckBody {
  state?: "delivered" | "read";
}

/** Validated query for listing delivery receipts. */
export interface DeliveryReceiptsQuery {
  limit?: number;
  offset?: number;
}

/** Authentication headers accepted by mailbox routes. */
export type SessionHeaders = import("../identity/schemas.ts").SessionHeaders;

/** JSON Schema for one mailbox message in create and poll responses. */
const mailboxMessageResponseSchema = {
  type: "object",
  properties: {
    id: uuidSchema,
    recipientDeviceId: uuidSchema,
    conversationId: { anyOf: [uuidSchema, { type: "null" }] },
    senderDeviceId: { anyOf: [uuidSchema, { type: "null" }] },
    envelope: { type: "string" },
    enqueuedAt: dateTimeResponseSchema,
    expiresAt: dateTimeResponseSchema,
    status: { type: "string", minLength: 1 },
  },
  required: [
    "id",
    "recipientDeviceId",
    "conversationId",
    "senderDeviceId",
    "envelope",
    "enqueuedAt",
    "expiresAt",
    "status",
  ],
  additionalProperties: false,
} as const;

/** JSON Schema for a successful mailbox submission response. */
export const mailboxCreateResponseSchema = {
  type: "object",
  properties: {
    messageId: uuidSchema,
    recipientDeviceId: uuidSchema,
    conversationId: { anyOf: [uuidSchema, { type: "null" }] },
    senderDeviceId: uuidSchema,
    envelope: { type: "string" },
    enqueuedAt: dateTimeResponseSchema,
    expiresAt: dateTimeResponseSchema,
    status: { type: "string", minLength: 1 },
  },
  required: [
    "messageId",
    "recipientDeviceId",
    "conversationId",
    "senderDeviceId",
    "envelope",
    "enqueuedAt",
    "expiresAt",
    "status",
  ],
  additionalProperties: false,
} as const;

/** JSON Schema for a successful mailbox poll response. */
export const mailboxPollResponseSchema = {
  type: "object",
  properties: {
    messages: { type: "array", items: mailboxMessageResponseSchema },
    nextCursor: { anyOf: [{ type: "string", minLength: 1 }, { type: "null" }] },
  },
  required: ["messages", "nextCursor"],
  additionalProperties: false,
} as const;

/** JSON Schema for a successful mailbox acknowledgement response. */
export const mailboxAckResponseSchema = {
  type: "object",
  properties: {
    messageId: uuidSchema,
    status: { type: "string", enum: ["acked"] },
    receipt: {
      type: "object",
      properties: {
        id: uuidSchema,
        state: { type: "string", minLength: 1 },
        receiptAt: dateTimeResponseSchema,
      },
      required: ["id", "state", "receiptAt"],
      additionalProperties: false,
    },
  },
  required: ["messageId", "status", "receipt"],
  additionalProperties: false,
} as const;

/** JSON Schema for a successful delivery receipt listing. */
export const deliveryReceiptsResponseSchema = {
  type: "object",
  properties: {
    receipts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: uuidSchema,
          messageId: uuidSchema,
          recipientDeviceId: uuidSchema,
          senderDeviceId: { anyOf: [uuidSchema, { type: "null" }] },
          state: { type: "string", minLength: 1 },
          receiptAt: dateTimeResponseSchema,
          metadata: { type: "object", additionalProperties: true },
        },
        required: ["id", "messageId", "recipientDeviceId", "senderDeviceId", "state", "receiptAt", "metadata"],
        additionalProperties: false,
      },
    },
  },
  required: ["receipts"],
  additionalProperties: false,
} as const;
