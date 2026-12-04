import { existsSync } from "node:fs";
import { describe, expect, test } from "vitest";

import { sha256 } from "../../src/encoding.ts";

// Bench labels keep the attachment digest name stable: results are compared
// against the committed baseline keyed by that name.
const BASELINE_DIR = "./apps/backend/test/perf/baselines";

/** Minimum current/baseline throughput ratio: a slowdown over 5% fails. */
const THROUGHPUT_RATIO_FLOOR = 0.95;

/**
 * Registers an attachment digest benchmark that either refreshes its committed
 * baseline artifact (when VITE_WRITE_BENCH is set), compares the current
 * throughput against it, or — when no baseline exists yet — reports throughput
 * measurement-only so a fresh checkout stays green until the coordinator
 * records the first baseline.
 */
function digestRegressionBench(
  name: string,
  artifact: string,
  task: () => void,
  assert: () => void,
): void {
  const baselinePath = `${BASELINE_DIR}/${artifact}.json`;
  test(name, { retry: 3 }, async ({ bench }) => {
    if (process.env.VITE_WRITE_BENCH) {
      // Refresh mode: run the benchmark and let writeResult commit the artifact.
      await bench(name, { writeResult: baselinePath }, task).run();
    } else if (existsSync(baselinePath)) {
      // Compare mode: never writes; bench.from() throws if the artifact is missing.
      const baselineName = `${name} (baseline)`;
      const results = await bench.compare(bench(name, task), bench.from(baselineName, baselinePath));
      const currentHz = results.get(name).throughput.mean;
      const baselineHz = results.get(baselineName).throughput.mean;
      expect(baselineHz).toBeGreaterThan(0);
      expect(currentHz / baselineHz).toBeGreaterThanOrEqual(THROUGHPUT_RATIO_FLOOR);
    } else {
      // No baseline recorded yet: measure without comparing so CI stays green.
      await bench(name, task).run();
    }
    assert();
  });
}

let lastDigest: Buffer | undefined;

describe("attachment sha256", () => {
  const size = 512 * 1024;
  const input = Buffer.alloc(size, 7);

  digestRegressionBench(
    "digest 512 KiB attachment",
    "attachment-sha-512kib",
    () => {
      lastDigest = sha256(input);
    },
    () => {
      expect(lastDigest?.byteLength).toBe(32);
    },
  );
});
