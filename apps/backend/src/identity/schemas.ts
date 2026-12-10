import { base64Schema } from "../encoding.ts";
import { uuidSchema } from "../uuid.ts";

/** Session lifetime used when enrolling a device. */
export const sessionDurationMs = 30 * 24 * 60 * 60 * 1000;

/** JSON Schema for device enrollment requests. */
export const deviceCreateBodySchema = {
  type: "object",
  properties: {
    deviceId: uuidSchema,
    userId: uuidSchema,
    identityPublicKey: base64Schema,
    algorithm: { type: "string", minLength: 1, maxLength: 64 },
  },
  required: ["deviceId", "userId"],
  additionalProperties: false,
} as const;

/** JSON Schema for device listing; limit defaults to 50 and is capped at 100. */
export const devicesQuerySchema = {
  type: "object",
  properties: {
    userId: uuidSchema,
    limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
  },
  required: ["userId"],
  additionalProperties: false,
} as const;

/** JSON Schema for the device id path parameter. */
export const deviceParamsSchema = {
  type: "object",
  properties: { deviceId: uuidSchema },
  required: ["deviceId"],
  additionalProperties: false,
} as const;

/** JSON Schema for a single device id query. */
export const deviceQuerySchema = {
  type: "object",
  properties: { deviceId: uuidSchema },
  required: ["deviceId"],
  additionalProperties: false,
} as const;

/** JSON Schema for signed prekey publication. */
export const signedPrekeyBodySchema = {
  type: "object",
  properties: {
    keyId: { type: "integer", minimum: 0, maximum: 2147483647 },
    publicKey: base64Schema,
    signature: base64Schema,
    expiresAt: { type: "string", format: "date-time" },
  },
  required: ["keyId", "publicKey", "signature", "expiresAt"],
  additionalProperties: false,
} as const;

/** JSON Schema for a bounded one-time prekey batch. */
export const oneTimePrekeyBodySchema = {
  type: "object",
  properties: {
    prekeys: {
      type: "array",
      minItems: 1,
      maxItems: 100,
      items: {
        type: "object",
        properties: {
          keyId: { type: "integer", minimum: 0, maximum: 2147483647 },
          publicKey: base64Schema,
        },
        required: ["keyId", "publicKey"],
        additionalProperties: false,
      },
    },
  },
  required: ["prekeys"],
  additionalProperties: false,
} as const;

/** JSON Schema for one-time prekey claims. */
export const claimPrekeyBodySchema = {
  type: "object",
  properties: { deviceId: uuidSchema },
  required: ["deviceId"],
  additionalProperties: false,
} as const;

const dateTimeResponseSchema = { type: "string", format: "date-time" } as const;

const identityKeyResponseSchema = {
  anyOf: [
    {
      type: "object",
      properties: {
        publicKey: base64Schema,
        algorithm: { type: "string" },
      },
      required: ["publicKey", "algorithm"],
      additionalProperties: false,
    },
    { type: "null" },
  ],
} as const;

/** JSON Schema for the common public error response body. */
export const identityErrorResponseSchema = {
  type: "object",
  properties: {
    statusCode: { type: "integer" },
    error: { type: "string" },
    message: { type: "string" },
    requestId: uuidSchema,
  },
  required: ["statusCode", "error", "message"],
  additionalProperties: false,
} as const;

/** JSON Schema for successful device enrollment responses. */
export const deviceCreateResponseSchema = {
  type: "object",
  properties: {
    deviceId: uuidSchema,
    userId: uuidSchema,
    identityKey: identityKeyResponseSchema,
    sessionToken: { type: "string", minLength: 1 },
    expiresAt: dateTimeResponseSchema,
  },
  required: ["deviceId", "userId", "identityKey", "sessionToken", "expiresAt"],
  additionalProperties: false,
} as const;

/** JSON Schema for a bounded device-list response. */
export const devicesResponseSchema = {
  type: "object",
  properties: {
    devices: {
      type: "array",
      items: {
        type: "object",
        properties: {
          deviceId: uuidSchema,
          userId: uuidSchema,
          createdAt: dateTimeResponseSchema,
          lastSeenAt: dateTimeResponseSchema,
          revokedAt: {
            anyOf: [dateTimeResponseSchema, { type: "null" }],
          },
        },
        required: ["deviceId", "userId", "createdAt", "lastSeenAt", "revokedAt"],
        additionalProperties: false,
      },
    },
  },
  required: ["devices"],
  additionalProperties: false,
} as const;

/** JSON Schema for a successful device-revocation response. */
export const deviceRevokeResponseSchema = {
  type: "object",
  properties: {
    deviceId: uuidSchema,
    revokedAt: dateTimeResponseSchema,
  },
  required: ["deviceId", "revokedAt"],
  additionalProperties: false,
} as const;

/** JSON Schema for successful single-device lookup responses. */
export const deviceResponseSchema = {
  type: "object",
  properties: {
    device: {
      type: "object",
      properties: {
        deviceId: uuidSchema,
        userId: uuidSchema,
        createdAt: dateTimeResponseSchema,
        lastSeenAt: dateTimeResponseSchema,
        identityKey: identityKeyResponseSchema,
      },
      required: ["deviceId", "userId", "createdAt", "lastSeenAt", "identityKey"],
      additionalProperties: false,
    },
  },
  required: ["device"],
  additionalProperties: false,
} as const;

/** JSON Schema for successful signed-prekey publication responses. */
export const signedPrekeyPublishResponseSchema = {
  type: "object",
  properties: {
    id: uuidSchema,
    deviceId: uuidSchema,
    keyId: { type: "integer", minimum: 0, maximum: 2147483647 },
  },
  required: ["id", "deviceId", "keyId"],
  additionalProperties: false,
} as const;

/** JSON Schema for successful one-time-prekey batch publication responses. */
export const oneTimePrekeysPublishResponseSchema = {
  type: "object",
  properties: {
    deviceId: uuidSchema,
    published: { type: "integer", minimum: 0 },
  },
  required: ["deviceId", "published"],
  additionalProperties: false,
} as const;

/** JSON Schema for successful one-time-prekey claim responses. */
export const oneTimePrekeyClaimResponseSchema = {
  type: "object",
  properties: {
    id: uuidSchema,
    deviceId: uuidSchema,
    keyId: { type: "integer", minimum: 0, maximum: 2147483647 },
    publicKey: base64Schema,
    createdAt: dateTimeResponseSchema,
    claimedAt: dateTimeResponseSchema,
    claimReceiptId: uuidSchema,
  },
  required: [
    "id",
    "deviceId",
    "keyId",
    "publicKey",
    "createdAt",
    "claimedAt",
    "claimReceiptId",
  ],
  additionalProperties: false,
} as const;

/** JSON Schema for successful signed-prekey directory lookup responses. */
export const signedPrekeyResponseSchema = {
  type: "object",
  properties: {
    signedPrekey: {
      type: "object",
      properties: {
        id: uuidSchema,
        deviceId: uuidSchema,
        keyId: { type: "integer", minimum: 0, maximum: 2147483647 },
        publicKey: base64Schema,
        signature: base64Schema,
        expiresAt: dateTimeResponseSchema,
        createdAt: dateTimeResponseSchema,
        identityKey: {
          type: "object",
          properties: {
            publicKey: base64Schema,
            algorithm: { type: "string" },
          },
          required: ["publicKey", "algorithm"],
          additionalProperties: false,
        },
      },
      required: [
        "id",
        "deviceId",
        "keyId",
        "publicKey",
        "signature",
        "expiresAt",
        "createdAt",
        "identityKey",
      ],
      additionalProperties: false,
    },
  },
  required: ["signedPrekey"],
  additionalProperties: false,
} as const;

/** Validated body for device enrollment. */
export interface DeviceBody {
  deviceId: string;
  userId: string;
  identityPublicKey?: string;
  algorithm?: string;
}

/** Validated device-list query; limit defaults to 50 and is capped at 100. */
export interface DevicesQuery {
  userId: string;
  limit?: number;
}

/** Validated path parameters for a device id. */
export interface DeviceParams {
  deviceId: string;
}

/** Validated query containing a single device id. */
export interface DeviceQuery {
  deviceId: string;
}

/** Validated body for publishing a signed prekey. */
export interface PrekeyBody {
  keyId: number;
  publicKey: string;
  signature: string;
  expiresAt: string;
}

/** Validated body for a one-time prekey batch. */
export interface OneTimePrekeyBody {
  prekeys: { keyId: number; publicKey: string }[];
}

/** Authentication and enrollment headers accepted by identity routes. */
export interface SessionHeaders {
  authorization?: string;
  "x-session-token"?: string;
  "x-enrollment-token"?: string;
}

/** Authenticated device derived from a validated session token. */
export interface Actor {
  id: string;
  userId: string;
  sessionId: string;
  tokenHash: Buffer;
}

/** Raw database row returned by an atomic prekey claim. */
export type ClaimedPrekey = Record<string, unknown> & {
  id: string;
  device_id: string;
  key_id: number;
  public_key: Buffer;
  created_at: Date;
  claimed_at: Date;
  claim_receipt_id: string;
};

/** Status code and body produced by an identity service. */
export interface IdentityResult {
  status: number;
  body: unknown;
}
