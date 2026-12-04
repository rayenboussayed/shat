import { afterEach, describe, expect, it } from "vitest";

import { validateEnrollmentInputs } from "../../src/identity/enrollment.ts";
import type { DeviceBody } from "../../src/identity/schemas.ts";

const validBody: DeviceBody = {
  deviceId: "00000000-0000-4000-8000-000000000001",
  userId: "user-1",
  identityPublicKey: Buffer.alloc(32).toString("base64"),
  algorithm: "ed25519",
};

describe("validateEnrollmentInputs", () => {
  const originalToken = process.env.SHAT_ENROLLMENT_TOKEN;
  const originalUserId = process.env.SHAT_ENROLLMENT_USER_ID;

  afterEach(() => {
    if (originalToken === undefined) delete process.env.SHAT_ENROLLMENT_TOKEN;
    else process.env.SHAT_ENROLLMENT_TOKEN = originalToken;
    if (originalUserId === undefined) delete process.env.SHAT_ENROLLMENT_USER_ID;
    else process.env.SHAT_ENROLLMENT_USER_ID = originalUserId;
  });

  it("reports unconfigured enrollment with 503", () => {
    delete process.env.SHAT_ENROLLMENT_TOKEN;
    delete process.env.SHAT_ENROLLMENT_USER_ID;
    expect(validateEnrollmentInputs(process.env, {}, validBody)).toEqual({ ok: false, status: 503 });
  });

  it("rejects a mismatched enrollment token with 401", () => {
    process.env.SHAT_ENROLLMENT_TOKEN = "correct-token-with-more-than-32-chars!!";
    process.env.SHAT_ENROLLMENT_USER_ID = "user-1";
    const result = validateEnrollmentInputs(process.env, { "x-enrollment-token": "wrong" }, validBody);
    expect(result).toEqual({ ok: false, status: 401 });
  });

  it("reports a configured token with a missing user id with 503", () => {
    process.env.SHAT_ENROLLMENT_TOKEN = "correct-token-with-more-than-32-chars!!";
    delete process.env.SHAT_ENROLLMENT_USER_ID;
    const result = validateEnrollmentInputs(process.env, {}, validBody);
    expect(result).toEqual({ ok: false, status: 503 });
  });

  it("rejects a wrong enrollment user with 403", () => {
    process.env.SHAT_ENROLLMENT_TOKEN = "correct-token-with-more-than-32-chars!!";
    process.env.SHAT_ENROLLMENT_USER_ID = "user-1";
    const result = validateEnrollmentInputs(
      process.env,
      { "x-enrollment-token": "correct-token-with-more-than-32-chars!!" },
      { ...validBody, userId: "user-2" },
    );
    expect(result).toEqual({ ok: false, status: 403 });
  });

  it("rejects a half-supplied identity key pair with 400", () => {
    process.env.SHAT_ENROLLMENT_TOKEN = "correct-token-with-more-than-32-chars!!";
    process.env.SHAT_ENROLLMENT_USER_ID = "user-1";
    const headers = { "x-enrollment-token": "correct-token-with-more-than-32-chars!!" };
    const result = validateEnrollmentInputs(process.env, headers, {
      deviceId: validBody.deviceId,
      userId: "user-1",
      identityPublicKey: Buffer.alloc(32).toString("base64"),
    });
    expect(result).toEqual({
      ok: false,
      status: 400,
      message: "Identity key fields must be supplied together",
    });
  });

  it("rejects an undecodable identity key with 400", () => {
    process.env.SHAT_ENROLLMENT_TOKEN = "correct-token-with-more-than-32-chars!!";
    process.env.SHAT_ENROLLMENT_USER_ID = "user-1";
    const headers = { "x-enrollment-token": "correct-token-with-more-than-32-chars!!" };
    const result = validateEnrollmentInputs(process.env, headers, {
      ...validBody,
      identityPublicKey: "!!!not-base64!!!",
    });
    expect(result).toEqual({ ok: false, status: 400, message: "The identity key is invalid" });
  });
});
