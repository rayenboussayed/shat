import { expect, test } from "vitest";

/** Committed baseline artifacts, keyed by the historical bench labels. */
const BASELINE_DIR = "./apps/backend/test/perf/baselines";

/** Minimum current/baseline throughput ratio: a slowdown over 5% fails. */
const THROUGHPUT_RATIO_FLOOR = 0.95;

/**
 * Registers a benchmark that refreshes its committed baseline artifact
 * when `VITE_WRITE_BENCH` is set, and otherwise compares current
 * throughput against that artifact. A missing artifact fails the bench:
 * `bench.from` throws, so a deleted baseline cannot pass silently.
 *
 * @param name - Bench label. Results compare against the baseline keyed
 *   by this name, so keep labels stable when renaming the measured code.
 * @param artifact - Baseline file name without the `.json` suffix.
 * @param task - The measured synchronous work.
 * @param assert - Assertions on the last measured result. Runs after the
 *   bench so a broken task fails on its own output, not on timing.
 */
export function regressionBench(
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
    } else {
      // Compare mode: never writes; bench.from() throws if the artifact is missing.
      const baselineName = `${name} (baseline)`;
      const results = await bench.compare(
        bench(name, task),
        bench.from(baselineName, baselinePath),
      );
      const currentHz = results.get(name).throughput.mean;
      const baselineHz = results.get(baselineName).throughput.mean;
      expect(baselineHz).toBeGreaterThan(0);
      expect(currentHz / baselineHz).toBeGreaterThanOrEqual(THROUGHPUT_RATIO_FLOOR);
    }
    assert();
  });
}
