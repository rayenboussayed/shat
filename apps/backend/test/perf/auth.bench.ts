import { describe, expect } from "vitest";

import { sha256 } from "../../src/encoding.ts";
import { decodeBase64, hashToken, newSessionToken } from "../../src/secrets.js";

import { regressionBench } from "./regression-bench.ts";

// Bench labels keep the historical AuthService.* names: results are compared
// against committed baselines keyed by those names, while the measured
// functions now live in secrets.ts with identical bodies.

let lastDecoded: Buffer | undefined;
let lastHashed: Buffer | undefined;
let lastToken: string | undefined;

describe("AuthService.decodeBase64", () => {
  for (const size of [32, 64, 256]) {
    const input = Buffer.alloc(size).toString("base64");
    regressionBench(
      `decode ${size} bytes`,
      `decode-${size}`,
      () => {
        lastDecoded = decodeBase64(input, size);
      },
      () => {
        expect(lastDecoded?.byteLength).toBe(size);
      },
    );
  }
});

describe("AuthService.hashToken", () => {
  for (const size of [32, 256, 1024]) {
    const input = "x".repeat(size);
    regressionBench(
      `hash ${size}-char token`,
      `hash-${size}`,
      () => {
        lastHashed = hashToken(input);
      },
      () => {
        expect(lastHashed?.byteLength).toBe(32);
      },
    );
  }
});

describe("large decode and digest", () => {
  const size = 512 * 1024;
  const input = Buffer.alloc(size, 7).toString("base64");

  regressionBench(
    "decode and digest 512 KiB",
    "decode-digest-512kib",
    () => {
      lastDecoded = decodeBase64(input, size);
      lastHashed = sha256(lastDecoded ?? Buffer.alloc(0));
    },
    () => {
      expect(lastDecoded?.byteLength).toBe(size);
      expect(lastHashed?.byteLength).toBe(32);
    },
  );
});

describe("AuthService.newSessionToken", () => {
  regressionBench(
    "generate session token",
    "session-token",
    () => {
      lastToken = newSessionToken();
    },
    () => {
      expect(lastToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    },
  );
});
