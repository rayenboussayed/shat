import { describe, expect, it } from "vitest";

import { parseIntervalMs } from "../../src/interval.ts";

describe("parseIntervalMs", () => {
  it("falls back to the default for missing or blank values", () => {
    expect(parseIntervalMs(undefined, 3_600_000)).toBe(3_600_000);
    expect(parseIntervalMs("", 3_600_000)).toBe(3_600_000);
    expect(parseIntervalMs("   ", 3_600_000)).toBe(3_600_000);
  });

  it("accepts zero as the disable value and ordinary intervals as-is", () => {
    expect(parseIntervalMs("0", 3_600_000)).toBe(0);
    expect(parseIntervalMs("60000", 3_600_000)).toBe(60_000);
    expect(parseIntervalMs("2147483647", 3_600_000)).toBe(2_147_483_647);
  });

  it("falls back for non-numeric, negative, fractional, and over-ceiling values", () => {
    expect(parseIntervalMs("abc", 3_600_000)).toBe(3_600_000);
    expect(parseIntervalMs("-5", 3_600_000)).toBe(3_600_000);
    expect(parseIntervalMs("1.5", 3_600_000)).toBe(3_600_000);
    expect(parseIntervalMs("3000000000", 3_600_000)).toBe(3_600_000);
  });
});
