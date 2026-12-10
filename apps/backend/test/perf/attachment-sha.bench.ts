import { describe, expect } from "vitest";

import { sha256 } from "../../src/encoding.ts";

import { regressionBench } from "./regression-bench.ts";

// Bench label keeps the attachment digest name stable: results are compared
// against the committed baseline keyed by that name.

let lastDigest: Buffer | undefined;

describe("attachment sha256", () => {
  const size = 512 * 1024;
  const input = Buffer.alloc(size, 7);

  regressionBench(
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
