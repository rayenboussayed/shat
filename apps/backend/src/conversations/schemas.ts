import { dateTimeResponseSchema } from "../http-schemas.ts";
import { uuidSchema } from "../uuid.ts";

/** JSON Schema for creating a direct conversation. */
export const conversationCreateBodySchema = {
  type: "object",
  properties: { recipientDeviceId: uuidSchema },
  required: ["recipientDeviceId"],
  additionalProperties: false,
} as const;

/** JSON Schema for listing conversations. */
export const conversationsQuerySchema = {
  type: "object",
  properties: {
    limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
    offset: { type: "integer", minimum: 0, default: 0 },
  },
  additionalProperties: false,
} as const;

/** Validated body for creating a direct conversation. */
export interface ConversationCreateBody {
  recipientDeviceId: string;
}

/** Validated query for listing conversations. */
export interface ConversationsQuery {
  limit?: number;
  offset?: number;
}

/** Authentication headers accepted by conversation routes. */
export type SessionHeaders = import("../identity/schemas.ts").SessionHeaders;

/** JSON Schema for one conversation in list responses. */
const conversationResponseSchema = {
  type: "object",
  properties: {
    id: uuidSchema,
    kind: { type: "string", enum: ["direct", "group"] },
    createdAt: dateTimeResponseSchema,
    members: { type: "array", items: uuidSchema },
  },
  required: ["id", "kind", "createdAt", "members"],
  additionalProperties: false,
} as const;

/** JSON Schema for a successful conversation creation response. */
export const conversationCreateResponseSchema = {
  type: "object",
  properties: {
    conversationId: uuidSchema,
    kind: { type: "string", enum: ["direct", "group"] },
    createdAt: dateTimeResponseSchema,
    members: { type: "array", items: uuidSchema },
  },
  required: ["conversationId", "kind", "createdAt", "members"],
  additionalProperties: false,
} as const;

/** JSON Schema for a successful conversation listing response. */
export const conversationsListResponseSchema = {
  type: "object",
  properties: {
    conversations: { type: "array", items: conversationResponseSchema },
  },
  required: ["conversations"],
  additionalProperties: false,
} as const;
