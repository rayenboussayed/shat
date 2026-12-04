import { describe, expect, it } from "vitest";

import { newSessionToken } from "../../src/secrets.js";

describe("secrets.newSessionToken", () => {
  it("issues url-safe tokens with 256 bits of entropy", () => {
    const token = newSessionToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newSessionToken()).not.toBe(token);
  });
});
