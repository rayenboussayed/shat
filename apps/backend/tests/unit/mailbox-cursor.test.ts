import { describe, expect, it } from "vitest";

import {
  decodeMailboxCursor,
  encodeMailboxCursor,
  isMailboxCursorPayload,
} from "../../src/mailbox/view.ts";

const at = "2026-01-02T03:04:05.006Z";
const id = "11111111-1111-4111-8111-111111111111";

describe("mailbox cursor codec", () => {
  it("round-trips a poll position", () => {
    const cursor = encodeMailboxCursor(at, id);
    expect(typeof cursor).toBe("string");
    expect(decodeMailboxCursor(cursor)).toEqual({ enqueuedAt: at, id });
  });

  it("round-trips Date inputs as ISO strings", () => {
    const cursor = encodeMailboxCursor(new Date(at), id);
    expect(decodeMailboxCursor(cursor)).toEqual({ enqueuedAt: at, id });
  });

  it("rejects cursors that are too short or too long", () => {
    expect(decodeMailboxCursor("")).toBeUndefined();
    expect(decodeMailboxCursor("abc")).toBeUndefined();
    expect(decodeMailboxCursor("a".repeat(513))).toBeUndefined();
  });

  it("fails closed on undecodable, non-object, or inexact payloads", () => {
    const toCursor = (value: unknown): string => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
    expect(decodeMailboxCursor(Buffer.from("not-json!!!", "utf8").toString("base64url"))).toBeUndefined();
    expect(decodeMailboxCursor(toCursor(null))).toBeUndefined();
    expect(decodeMailboxCursor(toCursor({ enqueuedAt: at, id, extra: 1 }))).toBeUndefined();
    expect(decodeMailboxCursor(toCursor({ enqueuedAt: at }))).toBeUndefined();
  });
});

describe("isMailboxCursorPayload", () => {
  it("accepts a well-formed payload", () => {
    expect(isMailboxCursorPayload({ enqueuedAt: at, id })).toBe(true);
  });

  it("rejects non-objects", () => {
    expect(isMailboxCursorPayload(null)).toBe(false);
    expect(isMailboxCursorPayload("x")).toBe(false);
    expect(isMailboxCursorPayload([at, id])).toBe(false);
  });

  it("rejects objects without exactly the two cursor keys", () => {
    expect(isMailboxCursorPayload({})).toBe(false);
    expect(isMailboxCursorPayload({ enqueuedAt: at })).toBe(false);
    expect(isMailboxCursorPayload({ id })).toBe(false);
    expect(isMailboxCursorPayload({ enqueuedAt: at, id, extra: 1 })).toBe(false);
  });

  it("rejects non-string fields", () => {
    expect(isMailboxCursorPayload({ enqueuedAt: 123, id })).toBe(false);
    expect(isMailboxCursorPayload({ enqueuedAt: at, id: 42 })).toBe(false);
  });

  it("rejects non-ISO timestamps and impossible dates", () => {
    expect(isMailboxCursorPayload({ enqueuedAt: "yesterday", id })).toBe(false);
    expect(isMailboxCursorPayload({ enqueuedAt: "2026-13-45T99:99:99Z", id })).toBe(false);
  });

  it("rejects non-canonical ids", () => {
    expect(isMailboxCursorPayload({ enqueuedAt: at, id: "not-a-uuid" })).toBe(false);
    const upper = "AAAAAAAA-BBBB-4111-8111-CCCCCCCCCCCC";
    expect(isMailboxCursorPayload({ enqueuedAt: at, id: upper })).toBe(false);
  });
});
