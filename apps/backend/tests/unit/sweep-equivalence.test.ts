import { describe, expect, it } from "vitest";

import {
  CallRegistry,
  callSweepFlags,
  pruneCallMapIndexed,
  pruneCallMapLinear,
} from "../../src/signaling/call-state.ts";
import type { CallRecord } from "../../src/signaling/call-state.ts";
import {
  KeyedRateLimiter,
  REPLAY_GUARD_CAPACITY,
  ReplayGuard,
  SlidingWindow,
  evictOldestSourceIndexed,
  liveTimestampCount,
  pruneKeyedSourcesIndexed,
  pruneKeyedSourcesLinear,
  pruneReplayIndexed,
  pruneReplayLinear,
  pruneTimestampsIndexed,
  pruneTimestampsLinear,
  sweepFlags,
} from "../../src/signaling/guards.ts";
import type {
  ReplayQueueCursor,
  ReplayQueueEntry,
  TimestampPruneCursor,
} from "../../src/signaling/guards.ts";
import { MAX_EVENT_LIFETIME_MS } from "../../src/signaling/schemas.ts";

/**
 * Sweep-equivalence proofs for the O(n) sweeps behind rollout flags.
 *
 * The flags default to the indexed paths. Equivalence is proven two ways: the exported linear and
 * indexed prune helpers are fuzzed against each other on identical inputs
 * (same survivors, same order), and each class is driven with randomized
 * operation sequences in lockstep with a model built on the indexed
 * helpers (same allow/deny verdict at every step).
 */

/** Deterministic PRNG (mulberry32) so every sequence is reproducible. */
function deterministicRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer in [min, max] from `next`. */
function int(next: () => number, min: number, max: number): number {
  return min + Math.floor(next() * (max - min + 1));
}

describe("rollout flags", () => {
  it("default to the indexed implementations (flipped after equivalence proof)", () => {
    expect(sweepFlags.useIndexedSlidingPrune).toBe(true);
    expect(sweepFlags.useIndexedKeyedPrune).toBe(true);
    expect(sweepFlags.useIndexedReplayPrune).toBe(true);
    expect(callSweepFlags.useIndexedCallPrune).toBe(true);
  });
});

/**
 * Runs a task with the given sweep flags, restoring the shipped defaults
 * afterwards. Flags are startup-fixed in production; tests use fresh class
 * instances under each configuration so no shared state leaks between runs.
 */
function withSweepFlags(flags: Partial<typeof sweepFlags>, task: () => void): void {
  const previous = { ...sweepFlags };
  Object.assign(sweepFlags, flags);
  try {
    task();
  } finally {
    Object.assign(sweepFlags, previous);
  }
}

function withCallSweepFlags(flags: Partial<typeof callSweepFlags>, task: () => void): void {
  const previous = { ...callSweepFlags };
  Object.assign(callSweepFlags, flags);
  try {
    task();
  } finally {
    Object.assign(callSweepFlags, previous);
  }
}

describe("sliding-window prune equivalence", () => {
  it("leaves identical live sequences for random arrays and cutoffs", () => {
    for (const seed of [1, 7, 42, 1234]) {
      const next = deterministicRandom(seed);
      for (let round = 0; round < 200; round += 1) {
        const length = int(next, 0, 60);
        const base = int(next, 0, 5000);
        // Mix monotonic and non-monotonic streams: the clock may jump
        // backwards, and both prunes only ever evict a timestamp prefix.
        const monotonic = next() < 0.5;
        const source: number[] = [];
        let time = base;
        for (let i = 0; i < length; i += 1) {
          time = monotonic ? time + int(next, 0, 50) : base + int(next, -200, 400);
          source.push(time);
        }
        const cutoff = base + int(next, -300, 500);

        const linear = [...source];
        pruneTimestampsLinear(linear, cutoff);

        const indexed = [...source];
        const cursor: TimestampPruneCursor = { head: 0 };
        pruneTimestampsIndexed(indexed, cursor, cutoff);

        expect(indexed.slice(cursor.head)).toEqual(linear);
        expect(liveTimestampCount(indexed, cursor)).toBe(linear.length);
      }
    }
  });

  it("compacts the dead prefix and drains back to a zero cursor", () => {
    const timestamps = [10, 20, 30, 40, 50];
    const cursor: TimestampPruneCursor = { head: 0 };
    pruneTimestampsIndexed(timestamps, cursor, 35);
    expect(timestamps.slice(cursor.head)).toEqual([40, 50]);
    pruneTimestampsIndexed(timestamps, cursor, 100);
    expect(timestamps).toEqual([]);
    expect(cursor.head).toBe(0);
    expect(liveTimestampCount(timestamps, cursor)).toBe(0);
  });

  it("class and indexed model agree step by step under interleaved inserts and prunes (shipped defaults)", () => {
    for (const seed of [3, 11, 99]) {
      const next = deterministicRandom(seed);
      const window = new SlidingWindow(3, 1000);
      const mirror: number[] = [];
      const cursor: TimestampPruneCursor = { head: 0 };
      const live = (): number[] => mirror.slice(cursor.head);
      let now = 10_000;
      for (let step = 0; step < 400; step += 1) {
        // The clock usually advances but sometimes jumps backwards.
        now += int(next, -1500, 800);
        const op = next();
        if (op < 0.45) {
          pruneTimestampsIndexed(mirror, cursor, now - 1000);
          let expected = false;
          if (live().length < 3) {
            mirror.push(now);
            expected = true;
          }
          expect(window.take(now)).toBe(expected);
        } else if (op < 0.65) {
          pruneTimestampsIndexed(mirror, cursor, now - 1000);
          expect(window.isFull(now)).toBe(live().length >= 3);
        } else if (op < 0.8) {
          window.record(now);
          mirror.push(now);
        } else {
          pruneTimestampsIndexed(mirror, cursor, now - 1000);
          expect(window.isEmpty(now)).toBe(live().length === 0);
        }
      }
    }
  });

  it("evicts oldest-first at capacity with exact-cutoff expiry", () => {
    const window = new SlidingWindow(2, 1000);
    expect(window.take(0)).toBe(true);
    expect(window.take(100)).toBe(true);
    expect(window.take(200)).toBe(false);
    // Cutoff 0 drops the timestamp at exactly 0 and keeps 100.
    expect(window.take(1000)).toBe(true);
    expect(window.take(1000)).toBe(false);
  });
});

describe("keyed-rate-limiter prune equivalence", () => {
  const buildPair = (specs: { source: string; times: number[] }[]) => {
    const linear = new Map<string, SlidingWindow>();
    const indexed = new Map<string, SlidingWindow>();
    for (const spec of specs) {
      const a = new SlidingWindow(3, 1000);
      const b = new SlidingWindow(3, 1000);
      for (const t of spec.times) {
        a.record(t);
        b.record(t);
      }
      linear.set(spec.source, a);
      indexed.set(spec.source, b);
    }
    return { linear, indexed };
  };

  it("keeps identical survivors and order for random registries and clocks", () => {
    for (const seed of [5, 13, 77]) {
      const next = deterministicRandom(seed);
      for (let round = 0; round < 100; round += 1) {
        const count = int(next, 0, 12);
        const specs: { source: string; times: number[] }[] = [];
        for (let i = 0; i < count; i += 1) {
          const times: number[] = [];
          const n = int(next, 0, 6);
          let t = int(next, 0, 3000);
          for (let j = 0; j < n; j += 1) {
            t += int(next, -400, 400);
            times.push(t);
          }
          specs.push({ source: `s${i}`, times });
        }
        const { linear, indexed } = buildPair(specs);
        const now = int(next, -500, 4000);
        pruneKeyedSourcesLinear(linear, now);
        pruneKeyedSourcesIndexed(indexed, now);
        expect(Array.from(indexed.keys())).toEqual(Array.from(linear.keys()));
        expect(indexed.size).toBe(linear.size);
        const probeNow = int(next, -500, 4000);
        for (const key of linear.keys()) {
          expect(indexed.get(key)?.isFull(probeNow)).toBe(linear.get(key)?.isFull(probeNow));
          expect(indexed.get(key)?.isEmpty(probeNow)).toBe(linear.get(key)?.isEmpty(probeNow));
        }
      }
    }
  });

  it("evicts the oldest source first at capacity", () => {
    const limiter = new KeyedRateLimiter(() => new SlidingWindow(2, 1000), 3);
    expect(limiter.take("s1", 0)).toBe(true);
    expect(limiter.take("s1", 0)).toBe(true);
    expect(limiter.take("s2", 0)).toBe(true);
    expect(limiter.take("s2", 0)).toBe(true);
    expect(limiter.take("s3", 0)).toBe(true);
    expect(limiter.take("s3", 0)).toBe(true);
    expect(limiter.size).toBe(3);
    // s4 arrives: s1, the oldest insertion, is evicted.
    expect(limiter.take("s4", 0)).toBe(true);
    expect(limiter.size).toBe(3);
    // s1 is fresh again; its return evicts s2, the oldest survivor.
    expect(limiter.take("s1", 0)).toBe(true);
    expect(limiter.take("s3", 0)).toBe(false);
    expect(limiter.take("s2", 0)).toBe(true);
  });

  it("deletes the first snapshot key still present", () => {
    const limiter = new KeyedRateLimiter(() => new SlidingWindow(2, 1000), 10);
    limiter.take("a", 0);
    limiter.take("b", 0);
    limiter.take("c", 0);
    const snapshot = ["a", "b", "c", "missing"];
    const mirror = new Map<string, SlidingWindow>();
    mirror.set("b", new SlidingWindow(2, 1000));
    mirror.set("c", new SlidingWindow(2, 1000));
    evictOldestSourceIndexed(mirror, snapshot);
    expect(Array.from(mirror.keys())).toEqual(["c"]);
  });

  it("class and indexed model agree step by step with interleaved prunes (shipped defaults)", () => {
    for (const seed of [21, 22]) {
      const next = deterministicRandom(seed);
      const limiter = new KeyedRateLimiter(() => new SlidingWindow(2, 500), 4);
      const mirror = new Map<string, SlidingWindow>();
      const mirrorWindowFor = (source: string, now: number): SlidingWindow => {
        const existing = mirror.get(source);
        if (existing) {
          return existing;
        }
        const snapshot = Array.from(mirror.keys());
        pruneKeyedSourcesIndexed(mirror, now, snapshot);
        if (mirror.size >= 4) {
          evictOldestSourceIndexed(mirror, snapshot);
        }
        const created = new SlidingWindow(2, 500);
        mirror.set(source, created);
        return created;
      };
      let now = 50_000;
      for (let step = 0; step < 300; step += 1) {
        now += int(next, -1200, 500);
        const source = `s${int(next, 0, 5)}`;
        const op = next();
        if (op < 0.5) {
          expect(mirrorWindowFor(source, now).take(now)).toBe(limiter.take(source, now));
        } else if (op < 0.7) {
          expect(mirrorWindowFor(source, now).isFull(now)).toBe(limiter.isFull(source, now));
        } else if (op < 0.85) {
          mirrorWindowFor(source, now).record(now);
          limiter.record(source, now);
        } else {
          pruneKeyedSourcesIndexed(mirror, now);
          limiter.prune(now);
        }
        if (step % 20 === 0) {
          expect(mirror.size).toBe(limiter.size);
        }
      }
      expect(mirror.size).toBe(limiter.size);
    }
  });
});

describe("replay-guard prune equivalence", () => {
  type Verdict = "accepted" | "duplicate" | "full";

  const recordMirror = (
    seen: Map<string, number>,
    queue: ReplayQueueEntry[],
    cursor: ReplayQueueCursor,
    callId: string,
    eventId: string,
    now: number,
  ): Verdict => {
    pruneReplayIndexed(seen, queue, cursor, now);
    const key = `${callId}:${eventId}`;
    if (seen.has(key)) {
      return "duplicate";
    }
    if (seen.size >= REPLAY_GUARD_CAPACITY) {
      return "full";
    }
    const expiresAt = now + MAX_EVENT_LIFETIME_MS;
    seen.set(key, expiresAt);
    queue.push({ key, expiresAt });
    return "accepted";
  };

  it("returns identical verdicts under random interleavings with clock jumps (shipped defaults)", () => {
    for (const seed of [8, 19, 2024]) {
      const next = deterministicRandom(seed);
      const guard = new ReplayGuard();
      const seen = new Map<string, number>();
      const queue: ReplayQueueEntry[] = [];
      const cursor: ReplayQueueCursor = { head: 0 };
      let now = 1_000_000;
      for (let step = 0; step < 500; step += 1) {
        now += int(next, -90_000, 30_000);
        const callId = `c${int(next, 0, 4)}`;
        const eventId = `e${int(next, 0, 9)}`;
        if (next() < 0.7) {
          expect(recordMirror(seen, queue, cursor, callId, eventId, now)).toBe(
            guard.record(callId, eventId, now),
          );
        } else {
          const remembered = seen.get(`${callId}:${eventId}`);
          expect(guard.has(callId, eventId, now)).toBe(remembered !== undefined && remembered > now);
        }
        if (step % 25 === 0) {
          expect(seen.size).toBe(guard.size);
        }
      }
      expect(seen.size).toBe(guard.size);
    }
  });

  it("skips stale generations so a re-recorded key never blocks the prune", () => {
    const seen = new Map<string, number>([
      ["B", 50],
      ["A", 200_000],
    ]);
    const queue: ReplayQueueEntry[] = [
      // Stale: A was deleted and re-recorded after this entry was queued.
      { key: "A", expiresAt: 60_000 },
      { key: "B", expiresAt: 50 },
      { key: "A", expiresAt: 200_000 },
    ];
    const cursor: ReplayQueueCursor = { head: 0 };
    const linear = new Map(seen);
    pruneReplayLinear(linear, 100);
    pruneReplayIndexed(seen, queue, cursor, 100);
    expect(Array.from(seen.keys())).toEqual(Array.from(linear.keys()));
    expect(Array.from(seen.keys())).toEqual(["A"]);
  });

  it("compacts the dead queue prefix even when the head entry is live", () => {
    // Continuous traffic: the first live entry must not strand the dead
    // prefix behind it. 1024 expired entries precede 1024 live ones, so
    // the walk stops at the first live entry with head at the compaction
    // threshold and must splice the prefix away.
    const seen = new Map<string, number>();
    const queue: ReplayQueueEntry[] = [];
    for (let i = 0; i < 2048; i += 1) {
      const expiresAt = i < 1024 ? 100 : 200_000;
      seen.set(`k${i}`, expiresAt);
      queue.push({ key: `k${i}`, expiresAt });
    }
    const cursor: ReplayQueueCursor = { head: 0 };
    pruneReplayIndexed(seen, queue, cursor, 1000);
    expect(seen.size).toBe(1024);
    expect(queue).toHaveLength(1024);
    expect(cursor.head).toBe(0);
    expect(queue[0]?.key).toBe("k1024");
  });

  it("refuses new ids at capacity and re-admits them after expiry (shipped defaults)", () => {
    const guard = new ReplayGuard();
    const seen = new Map<string, number>();
    const queue: ReplayQueueEntry[] = [];
    const cursor: ReplayQueueCursor = { head: 0 };
    const now = 5_000_000;
    for (let i = 0; i < REPLAY_GUARD_CAPACITY; i += 1) {
      expect(guard.record("c", `e${i}`, now)).toBe("accepted");
      expect(recordMirror(seen, queue, cursor, "c", `e${i}`, now)).toBe("accepted");
    }
    expect(guard.record("c", "overflow", now)).toBe("full");
    expect(recordMirror(seen, queue, cursor, "c", "overflow", now)).toBe("full");
    expect(guard.size).toBe(REPLAY_GUARD_CAPACITY);
    expect(seen.size).toBe(REPLAY_GUARD_CAPACITY);
    const later = now + MAX_EVENT_LIFETIME_MS + 1;
    expect(guard.record("c", "after-expiry", later)).toBe("accepted");
    expect(recordMirror(seen, queue, cursor, "c", "after-expiry", later)).toBe("accepted");
    expect(guard.size).toBe(seen.size);
  });
});

describe("call-registry prune equivalence", () => {
  const RINGING_TTL_MS = 60 * 1000;
  const ACTIVE_TTL_MS = 4 * 60 * 60 * 1000;

  const randomRecord = (next: () => number, id: string, now: number): CallRecord => ({
    callId: id,
    callerDeviceId: "a",
    calleeDeviceId: "b",
    phase: (next() < 0.5 ? "ringing" : "active") as CallRecord["phase"],
    updatedAt: now - int(next, 0, 5 * 60 * 60 * 1000),
  });

  it("keeps identical survivors and order for random registries and clocks", () => {
    for (const seed of [4, 16]) {
      const next = deterministicRandom(seed);
      for (const size of [0, 1, 50, 500]) {
        const linear = new Map<string, CallRecord>();
        const indexed = new Map<string, CallRecord>();
        const now = 20_000_000;
        for (let i = 0; i < size; i += 1) {
          const record = randomRecord(next, `call-${i}`, now);
          linear.set(record.callId, { ...record });
          indexed.set(record.callId, { ...record });
        }
        const pruneAt = int(next, -100_000, 30_000_000);
        pruneCallMapLinear(linear, pruneAt);
        pruneCallMapIndexed(indexed, pruneAt);
        expect(Array.from(indexed.keys())).toEqual(Array.from(linear.keys()));
      }
    }
  });

  it("keeps identical survivors at capacity scale (10k live calls)", () => {
    const now = 20_000_000;
    const linear = new Map<string, CallRecord>();
    const indexed = new Map<string, CallRecord>();
    for (let i = 0; i < 10_000; i += 1) {
      const record: CallRecord = {
        callId: `call-${i}`,
        callerDeviceId: "a",
        calleeDeviceId: "b",
        phase: "active",
        updatedAt: now,
      };
      linear.set(record.callId, { ...record });
      indexed.set(record.callId, { ...record });
    }
    pruneCallMapLinear(linear, now + ACTIVE_TTL_MS);
    pruneCallMapIndexed(indexed, now + ACTIVE_TTL_MS);
    expect(indexed.size).toBe(10_000);
    expect(Array.from(indexed.keys())).toEqual(Array.from(linear.keys()));
  });

  it("start/get/size agree step by step with the indexed model (shipped defaults)", () => {
    for (const seed of [30, 31]) {
      const next = deterministicRandom(seed);
      const registry = new CallRegistry();
      const mirror = new Map<string, CallRecord>();
      const mirrorStart = (callId: string, at: number): boolean => {
        pruneCallMapIndexed(mirror, at);
        if (mirror.has(callId) || mirror.size >= 10_000) {
          return false;
        }
        mirror.set(callId, {
          callId,
          callerDeviceId: "a",
          calleeDeviceId: "b",
          phase: "ringing",
          updatedAt: at,
        });
        return true;
      };
      const mirrorGet = (callId: string, at: number): CallRecord | undefined => {
        const call = mirror.get(callId);
        if (!call) {
          return undefined;
        }
        const ttl = call.phase === "ringing" ? RINGING_TTL_MS : ACTIVE_TTL_MS;
        if (at - call.updatedAt > ttl) {
          mirror.delete(callId);
          return undefined;
        }
        return call;
      };
      let now = 1_000_000;
      for (let step = 0; step < 400; step += 1) {
        now += int(next, -200_000, 60_000);
        const id = `call-${int(next, 0, 9)}`;
        if (next() < 0.5) {
          expect(mirrorStart(id, now)).toBe(registry.start(id, "a", "b", now));
        } else {
          expect(mirrorGet(id, now)).toEqual(registry.get(id, now));
        }
        if (step % 40 === 0) {
          expect(mirror.size).toBe(registry.size);
        }
      }
      expect(mirror.size).toBe(registry.size);
    }
  });

  it("runs the invite-to-end lifecycle and drops expired calls", () => {
    const registry = new CallRegistry();
    expect(registry.start("c1", "callerA", "calleeB", 1000)).toBe(true);
    expect(registry.start("c1", "callerA", "calleeB", 1000)).toBe(false);
    expect(registry.decide("c1", "call.accept", "calleeB", 1000)).toEqual({
      ok: true,
      recipientDeviceId: "callerA",
      effect: "active",
    });
    registry.apply("c1", "active", 1000);
    expect(registry.decide("c1", "rtc.offer", "callerA", 2000)).toEqual({
      ok: true,
      recipientDeviceId: "calleeB",
      effect: "keep",
    });
    expect(registry.decide("c1", "call.end", "callerA", 3000)).toEqual({
      ok: true,
      recipientDeviceId: "calleeB",
      effect: "end",
    });
    registry.apply("c1", "end", 3000);
    expect(registry.get("c1", 3000)).toBeUndefined();
    expect(registry.decide("c1", "rtc.offer", "callerA", 3000)).toEqual({
      ok: false,
      refusal: "NOT_FOUND",
    });

    expect(registry.start("c2", "callerA", "calleeB", 0)).toBe(true);
    // Exactly at the TTL the call is still live; one millisecond later it is gone.
    expect(registry.get("c2", RINGING_TTL_MS)).toBeDefined();
    expect(registry.get("c2", RINGING_TTL_MS + 1)).toBeUndefined();
  });
});

/**
 * Flag-on lockstep proofs: the same operation sequences driven through fresh
 * class instances with flags off and on must produce identical verdicts.
 * Flags are startup-fixed in production; tests flip them with restoration.
 */
describe("flag-on class lockstep", () => {
  it("sliding windows agree with flags off and on", () => {
    for (const seed of [7, 77]) {
      const script: { op: string; at: number }[] = [];
      const next = deterministicRandom(seed);
      let now = 50_000;
      for (let step = 0; step < 300; step += 1) {
        now += int(next, -900, 500);
        const roll = next();
        script.push({ op: roll < 0.5 ? "take" : roll < 0.75 ? "full" : "empty", at: now });
      }
      const run = (): (boolean | number)[] => {
        const window = new SlidingWindow(3, 1000);
        return script.map(({ op, at }) => {
          if (op === "take") return window.take(at) ? 1 : 0;
          if (op === "full") return window.isFull(at) ? 1 : 0;
          return window.isEmpty(at) ? 1 : 0;
        });
      };
      let off: (boolean | number)[] = [];
      withSweepFlags({ useIndexedSlidingPrune: false }, () => {
        off = run();
      });
      let on: (boolean | number)[] = [];
      withSweepFlags({ useIndexedSlidingPrune: true }, () => {
        on = run();
      });
      expect(on).toEqual(off);
      expect(sweepFlags.useIndexedSlidingPrune).toBe(true);
    }
  });

  it("keyed limiters agree with flags off and on", () => {
    for (const seed of [8, 88]) {
      const script: { op: string; source: string; at: number }[] = [];
      const next = deterministicRandom(seed);
      let now = 50_000;
      for (let step = 0; step < 300; step += 1) {
        now += int(next, -900, 500);
        const roll = next();
        script.push({
          op: roll < 0.5 ? "take" : roll < 0.75 ? "record" : "full",
          source: `s${int(next, 0, 7)}`,
          at: now,
        });
      }
      const run = (): number[] => {
        const limiter = new KeyedRateLimiter(() => new SlidingWindow(2, 1000), 5);
        return script.map(({ op, source, at }) => {
          if (op === "take") return limiter.take(source, at) ? 1 : 0;
          if (op === "record") {
            limiter.record(source, at);
            return -1;
          }
          return limiter.isFull(source, at) ? 1 : 0;
        });
      };
      let off: number[] = [];
      withSweepFlags({ useIndexedKeyedPrune: false }, () => {
        off = run();
      });
      let on: number[] = [];
      withSweepFlags({ useIndexedKeyedPrune: true }, () => {
        on = run();
      });
      expect(on).toEqual(off);
      expect(sweepFlags.useIndexedKeyedPrune).toBe(true);
    }
  });

  it("replay guards agree with flags off and on", () => {
    for (const seed of [9, 99]) {
      const script: { call: string; event: string; at: number }[] = [];
      const next = deterministicRandom(seed);
      let now = 50_000;
      for (let step = 0; step < 300; step += 1) {
        now += int(next, -1200, 700);
        script.push({ call: `c${int(next, 0, 4)}`, event: `e${int(next, 0, 6)}`, at: now });
      }
      const run = (): string[] => {
        const guard = new ReplayGuard();
        const verdicts: string[] = script.map(({ call, event, at }) => guard.record(call, event, at));
        verdicts.push(`size:${guard.size}`);
        return verdicts;
      };
      let off: string[] = [];
      withSweepFlags({ useIndexedReplayPrune: false }, () => {
        off = run();
      });
      let on: string[] = [];
      withSweepFlags({ useIndexedReplayPrune: true }, () => {
        on = run();
      });
      expect(on).toEqual(off);
      expect(sweepFlags.useIndexedReplayPrune).toBe(true);
    }
  });

  it("call registries agree with flags off and on", () => {
    for (const seed of [10, 110]) {
      const script: { op: string; id: string; at: number }[] = [];
      const next = deterministicRandom(seed);
      let now = 1_000_000;
      for (let step = 0; step < 300; step += 1) {
        now += int(next, -200_000, 60_000);
        script.push({ op: next() < 0.5 ? "start" : "get", id: `call-${int(next, 0, 9)}`, at: now });
      }
      const run = (): string[] => {
        const registry = new CallRegistry();
        return script.map(({ op, id, at }) => {
          if (op === "start") {
            return registry.start(id, "a", "b", at) ? "started" : "rejected";
          }
          return registry.get(id, at) ? "live" : "gone";
        });
      };
      let off: string[] = [];
      withCallSweepFlags({ useIndexedCallPrune: false }, () => {
        off = run();
      });
      let on: string[] = [];
      withCallSweepFlags({ useIndexedCallPrune: true }, () => {
        on = run();
      });
      expect(on).toEqual(off);
      expect(callSweepFlags.useIndexedCallPrune).toBe(true);
    }
  });
});
