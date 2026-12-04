import { existsSync } from "node:fs";
import { describe, expect, test } from "vitest";

import { MAX_EVENT_BYTES, validateEnvelope } from "../../src/signaling/schemas.ts";
import type { ValidationResult } from "../../src/signaling/schemas.ts";

// Bench labels keep the validator name stable: results are compared against
// the committed baseline keyed by that name.
const BASELINE_DIR = "./apps/backend/test/perf/baselines";

/** Minimum current/baseline throughput ratio: a slowdown over 5% fails. */
const THROUGHPUT_RATIO_FLOOR = 0.95;

/**
 * Registers the envelope-validation benchmark. Refreshes its committed
 * baseline artifact when VITE_WRITE_BENCH is set, compares against it when
 * the artifact exists, and measures without comparing on a fresh checkout
 * so the suite stays green until the coordinator records the baseline.
 */
function validateRegressionBench(
  name: string,
  artifact: string,
  task: () => void,
  assert: () => void,
): void {
  const baselinePath = `${BASELINE_DIR}/${artifact}.json`;
  test(name, { retry: 3 }, async ({ bench }) => {
    if (process.env.VITE_WRITE_BENCH) {
      await bench(name, { writeResult: baselinePath }, task).run();
    } else if (existsSync(baselinePath)) {
      const baselineName = `${name} (baseline)`;
      const results = await bench.compare(bench(name, task), bench.from(baselineName, baselinePath));
      const currentHz = results.get(name).throughput.mean;
      const baselineHz = results.get(baselineName).throughput.mean;
      expect(baselineHz).toBeGreaterThan(0);
      expect(currentHz / baselineHz).toBeGreaterThanOrEqual(THROUGHPUT_RATIO_FLOOR);
    } else {
      await bench(name, task).run();
    }
    assert();
  });
}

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

  validateRegressionBench(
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
