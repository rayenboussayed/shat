import { readSecretEnv } from "../admin/env-secret.ts";
import {
  decodeBase64,
  matchesSecret,
  matchesUtf8,
} from "../secrets.ts";
import type {
  DeviceBody,
  SessionHeaders,
} from "./schemas.ts";

/** Failure outcome for enrollment validation, mapped by the caller to its own responses. */
interface EnrollmentFailure {
  readonly ok: false;
  readonly status: 400 | 401 | 403 | 503;
  readonly message?: string;
}

/** Validated enrollment inputs ready for the create-device transaction. */
interface EnrollmentSuccess {
  readonly ok: true;
  readonly key: Buffer | undefined;
}

/** Discriminated result of enrollment input validation. */
export type EnrollmentValidation = EnrollmentFailure | EnrollmentSuccess;

/**
 * Validates device enrollment inputs: bootstrap token configuration, enrollment
 * token match, user match, and identity key pair shape and encoding.
 *
 * Returns validated key material on success, or a status-coded failure the
 * caller maps to its existing responses. No database access, no side effects.
 */
export function validateEnrollmentInputs(
  env: NodeJS.ProcessEnv,
  headers: SessionHeaders,
  body: DeviceBody,
): EnrollmentValidation {
  const enrollmentToken = readSecretEnv(env, "SHAT_ENROLLMENT_TOKEN", 32);
  const enrollmentUserId = env.SHAT_ENROLLMENT_USER_ID;
  if (!enrollmentToken || !enrollmentUserId) {
    return { ok: false, status: 503 };
  }
  if (!matchesSecret(headers["x-enrollment-token"] ?? "", enrollmentToken)) {
    return { ok: false, status: 401 };
  }

  const { userId, identityPublicKey, algorithm } = body;
  if (!matchesUtf8(userId, enrollmentUserId)) {
    return { ok: false, status: 403 };
  }
  if ((identityPublicKey === undefined) !== (algorithm === undefined)) {
    return {
      ok: false,
      status: 400,
      message: "Identity key fields must be supplied together",
    };
  }

  const key =
    identityPublicKey === undefined ? undefined : decodeBase64(identityPublicKey, 32);
  if (identityPublicKey !== undefined && !key) {
    return { ok: false, status: 400, message: "The identity key is invalid" };
  }

  return { ok: true, key };
}
