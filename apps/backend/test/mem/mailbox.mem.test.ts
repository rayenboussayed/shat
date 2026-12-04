import { describe, expect, it } from "vitest";

import type { MailboxMessageRow } from "../../src/mailbox/view.ts";
import { decodeMailboxCursor, encodeMailboxCursor, toMailboxMessageView } from "../../src/mailbox/view.ts";

/** Heap growth must stay below 95% of the absolute cap, a tighter bound than the cap itself. */
const HEAP_RATIO_TOLERANCE = 0.95;

/** Returns true when an explicit GC cycle can be forced. */
function canCollect(): boolean {
  return typeof global.gc === "function";
}

/** Forces a garbage collection cycle when the runtime exposes one. */
function collect(): void {
  global.gc?.();
}

/** Builds a synthetic queued mailbox row with a distinct id and queue time. */
function mailboxRow(index: number): MailboxMessageRow {
  const suffix = index.toString(16).padStart(12, "0");
  return {
    id: `00000000-0000-1000-8000-${suffix}`,
    recipientDeviceId: "00000000-0000-1000-8000-000000000001",
    conversationId: null,
    senderDeviceId: "00000000-0000-1000-8000-000000000002",
    envelope: Buffer.alloc(64, index % 256),
    enqueuedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, index % 1000)),
    expiresAt: new Date(Date.UTC(2026, 0, 2)),
    status: "queued",
    ackedAt: null,
    attemptCount: 0,
  };
}

describe("mailbox memory", () => {
  it("does not retain message views beyond a bound", () => {
    collect();
    const before = process.memoryUsage().heapUsed;
    let lastView: ReturnType<typeof toMailboxMessageView> | undefined;
    for (let index = 0; index < 100_000; index += 1) {
      lastView = toMailboxMessageView(mailboxRow(index));
    }
    collect();
    const after = process.memoryUsage().heapUsed;
    expect(lastView?.status).toBe("queued");
    if (canCollect()) {
      expect(after - before).toBeLessThan(32 * 1024 * 1024);
      // Tighter bound than the absolute cap: retained growth must stay inside
      // the 0.95 band so a near-cap result fails.
      expect((after - before) / (32 * 1024 * 1024)).toBeLessThanOrEqual(HEAP_RATIO_TOLERANCE);
    }
  });

  it("does not retain cursors beyond a bound", () => {
    collect();
    const before = process.memoryUsage().heapUsed;
    let lastCursor: string | undefined;
    for (let index = 0; index < 20_000; index += 1) {
      const row = mailboxRow(index);
      const encoded = encodeMailboxCursor(row.enqueuedAt, row.id);
      lastCursor = decodeMailboxCursor(encoded)?.id;
    }
    collect();
    const after = process.memoryUsage().heapUsed;
    // Only the last cursor is retained, so a leak in the codec helpers would still show up here.
    expect(typeof lastCursor).toBe("string");
    if (canCollect()) {
      expect(after - before).toBeLessThan(4 * 1024 * 1024);
      expect((after - before) / (4 * 1024 * 1024)).toBeLessThanOrEqual(HEAP_RATIO_TOLERANCE);
    }
  });
});
