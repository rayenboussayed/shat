import { randomBytes } from "node:crypto";
import { decodeCanonicalBase64, digestsEqual, sha256 } from "./encoding.ts";

/** Generates a fresh session token. */
export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Hashes a session or enrollment secret with SHA-256. */
export function hashToken(token: string): Buffer {
  return sha256(Buffer.from(token, "utf8"));
}

/** Compares an enrollment secret in constant time via its SHA-256 digest. */
export function matchesSecret(candidate: string, expected: string): boolean {
  const candidateHash = hashToken(candidate);
  const expectedHash = hashToken(expected);
  return digestsEqual(candidateHash, expectedHash);
}

/** Compares two UTF-8 strings in constant time, including a length check. */
export function matchesUtf8(candidate: string, expected: string): boolean {
  const candidateBytes = Buffer.from(candidate, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return digestsEqual(candidateBytes, expectedBytes);
}

/** Decodes canonical base64 with an exact byte length. */
export function decodeBase64(value: string, expectedByteLength: number): Buffer | undefined {
  const decoded = decodeCanonicalBase64(value, expectedByteLength);
  return decoded?.length === expectedByteLength ? decoded : undefined;
}
