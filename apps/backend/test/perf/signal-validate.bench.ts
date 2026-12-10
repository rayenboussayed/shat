import { describe, expect } from "vitest";

import { MAX_EVENT_BYTES, validateEnvelope } from "../../src/signaling/schemas.ts";
import type { ValidationResult } from "../../src/signaling/schemas.ts";

import { regressionBench } from "./regression-bench.ts";

// Bench label keeps the validator name stable: results are compared against
// the committed baseline keyed by that name.

/**
 * Builds the largest valid signaling envelope: an rtc.offer carrying a
 * max-length SDP. Its JSON sits just under the 16 KiB cap, so the bench
 * measures the worst-case per-event CPU cost on the signaling hot path.
 */
function buildMaxEnvelope(now: number): Record<string, unknown> {
  return {
    v: 1,
    id: "11111111-1111-4111-8111-111111111111",
    type: "rtc.offer",
    callId: "22222222-2222-4222-8222-222222222222",
    sentAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 30_000).toISOString(),
    payload: { sdp: "a".repeat(12 * 1024) },
  };
}

let lastResult: ValidationResult | undefined;

describe("signal.validateEnvelope", () => {
  const raw = buildMaxEnvelope(Date.now());
  const jsonBytes = Buffer.byteLength(JSON.stringify(raw), "utf8");

  regressionBench(
    "validateEnvelope 16KiB-cap event",
    "signal-validate-16kib",
    () => {
      const now = Date.now();
      raw.sentAt = new Date(now).toISOString();
      raw.expiresAt = new Date(now + 30_000).toISOString();
      lastResult = validateEnvelope(raw, now);
    },
    () => {
      expect(jsonBytes).toBeLessThanOrEqual(MAX_EVENT_BYTES);
      expect(jsonBytes).toBeGreaterThan(12 * 1024);
      expect(lastResult?.ok).toBe(true);
    },
  );
});
