import { uuidSchema } from "./uuid.ts";

/** JSON Schema for the common public error response body. */
export const publicErrorResponseSchema = {
  type: "object",
  properties: {
    statusCode: { type: "integer" },
    error: { type: "string" },
    message: { type: "string" },
    // Added by the global filter only for allowlisted public domain codes;
    // declared here so a future allowlist entry is not stripped.
    code: { type: "string" },
    requestId: uuidSchema,
  },
  required: ["statusCode", "error", "message"],
  additionalProperties: false,
} as const;

/** JSON Schema fragment for an ISO date-time string. */
export const dateTimeResponseSchema = { type: "string", format: "date-time" } as const;
