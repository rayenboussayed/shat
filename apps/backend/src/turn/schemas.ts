/** JSON Schema for a successful TURN credential response. */
export const turnCredentialResponseSchema = {
  type: "object",
  properties: {
    username: { type: "string", minLength: 1 },
    password: { type: "string", minLength: 1 },
    ttlSeconds: { type: "integer", minimum: 1 },
    expiresAt: { type: "string", format: "date-time" },
    uris: { type: "array", items: { type: "string", minLength: 1 } },
  },
  required: ["username", "password", "ttlSeconds", "expiresAt", "uris"],
  additionalProperties: false,
} as const;
