/** JSON Schema for the telemetry summary response. */
export const telemetrySummaryResponseSchema = {
  type: "object",
  properties: {
    startedAt: { type: "string", format: "date-time" },
    endsAt: { type: "string", format: "date-time" },
    requests: { type: "integer", minimum: 0 },
    errors: { type: "integer", minimum: 0 },
    enrolledDevices: { type: "integer", minimum: 0 },
    files: { type: "integer", minimum: 0 },
    fileBytes: { type: "integer", minimum: 0 },
  },
  required: ["startedAt", "endsAt", "requests", "errors", "enrolledDevices", "files", "fileBytes"],
  additionalProperties: false,
} as const;
