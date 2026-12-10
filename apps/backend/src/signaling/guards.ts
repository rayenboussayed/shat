import { Injectable } from "@nestjs/common";
import { MAX_EVENT_LIFETIME_MS } from "./schemas.ts";

/** Events one connection may send per window. */
export const RATE_LIMIT_EVENTS = 30;

/** Length of the rate-limit window in milliseconds. */
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

/** Most event ids remembered by one server instance before new events are refused. */
export const REPLAY_GUARD_CAPACITY = 10_000;

/** Most failed authentication handshakes accepted from one source before new ones are refused. */
export const MAX_FAILED_AUTH_ATTEMPTS = 50;

/** Most pre-auth connection attempts accepted from one source per window. */
export const MAX_PRE_AUTH_CONNECTIONS = 60;

/** Window over which failed authentication handshakes and connections are counted. */
const FAILED_AUTH_WINDOW_MS = 10 * 1000;

/** Most source keys tracked at once before the oldest is evicted. */
const MAX_TRACKED_SOURCES = 10_000;

/**
 * Rollout flags for the indexed sweep implementations.
 *
 * Defaults flipped on after the sweep-equivalence suite proved the indexed
 * paths match the linear originals. Linear fallbacks stay until the removal
 * subtask; tests may flip these with restoration since every test uses
 * fresh instances. Never toggle them on a live instance: cursor and queue
 * state belong to the path that created them.
 */
export const sweepFlags = {
  /** Indexed sliding-window prune (head cursor + single splice). */
  useIndexedSlidingPrune: true,
  /** Indexed keyed-limiter prune and oldest-source eviction. */
  useIndexedKeyedPrune: true,
  /** Indexed replay-guard prune (generation-stamped queue). */
  useIndexedReplayPrune: true,
};

/** Mutable head cursor for the indexed timestamp prune. `head` counts consumed prefix entries. */
export interface TimestampPruneCursor {
  head: number;
}

/**
 * Drops timestamps at or before `cutoff` with the original shift loop.
 *
 * @param timestamps - The window's timestamps, oldest first. Mutated in place.
 * @param cutoff - Entries at or before this time are dropped.
 */
export function pruneTimestampsLinear(timestamps: number[], cutoff: number): void {
  while (timestamps.length > 0 && (timestamps[0] ?? 0) <= cutoff) {
    timestamps.shift();
  }
}

/**
 * Indexed alternative to the shift loop: advances a head cursor past expired
 * prefix entries instead of shifting once per entry, then reclaims the dead
 * prefix with a single splice once it is worth reclaiming. The live sequence
 * `timestamps.slice(cursor.head)` always equals the array the linear prune
 * leaves behind, so allow/deny outcomes and eviction order are identical.
 *
 * @param timestamps - The window's timestamps, oldest first. Mutated in place.
 * @param cursor - The head cursor. Mutated in place.
 * @param cutoff - Entries at or before this time are dropped.
 */
export function pruneTimestampsIndexed(
  timestamps: number[],
  cursor: TimestampPruneCursor,
  cutoff: number,
): void {
  while (cursor.head < timestamps.length && (timestamps[cursor.head] ?? 0) <= cutoff) {
    cursor.head += 1;
  }
  if (cursor.head > 0 && (cursor.head >= 128 || cursor.head * 2 >= timestamps.length)) {
    timestamps.splice(0, cursor.head);
    cursor.head = 0;
  }
}

/**
 * Counts live entries visible through `cursor`.
 *
 * @param timestamps - The window's timestamps, oldest first.
 * @param cursor - The head cursor. At zero this equals `timestamps.length`.
 * @returns The number of live entries.
 */
export function liveTimestampCount(timestamps: number[], cursor: TimestampPruneCursor): number {
  return timestamps.length - cursor.head;
}

/**
 * Sliding-window timestamp counter, bounded to `max` events per `windowMs`.
 * Subclasses provide the budget and window; state is in memory and per process.
 */
export class SlidingWindow {
  private readonly timestamps: number[] = [];
  private readonly cursor: TimestampPruneCursor = { head: 0 };

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** True when this window already holds its full quota. */
  isFull(now: number): boolean {
    this.prune(now);
    return this.liveCount() >= this.max;
  }

  /** Records one event in this window. */
  record(now: number): void {
    this.timestamps.push(now);
  }

  /** Admits an event when the window has room, recording it on success. */
  take(now: number): boolean {
    if (this.isFull(now)) {
      return false;
    }
    this.record(now);
    return true;
  }

  /** True when no live events remain, so a keyed registry can drop the source. */
  isEmpty(now: number): boolean {
    this.prune(now);
    return this.liveCount() === 0;
  }

  /** Live entries after the last prune. Equals `length` while the indexed path is off. */
  private liveCount(): number {
    return liveTimestampCount(this.timestamps, this.cursor);
  }

  /** Drops events older than the window. */
  private prune(now: number): void {
    const cutoff = now - this.windowMs;
    if (sweepFlags.useIndexedSlidingPrune) {
      pruneTimestampsIndexed(this.timestamps, this.cursor, cutoff);
    } else {
      pruneTimestampsLinear(this.timestamps, cutoff);
    }
  }
}

/** Bounded sliding-window counter for failed signaling handshakes from one source. */
export class FailedAuthLimiter extends SlidingWindow {
  constructor() {
    super(MAX_FAILED_AUTH_ATTEMPTS, FAILED_AUTH_WINDOW_MS);
  }
}

/** Cheap per-source connection cap applied before any database lookup. */
export class PreAuthLimiter extends SlidingWindow {
  constructor() {
    super(MAX_PRE_AUTH_CONNECTIONS, FAILED_AUTH_WINDOW_MS);
  }
}

/** Sliding-window event limiter for one connection. */
export class ConnectionRateLimiter extends SlidingWindow {
  constructor() {
    super(RATE_LIMIT_EVENTS, RATE_LIMIT_WINDOW_MS);
  }
}

/**
 * Original keyed prune: deletes empty windows while iterating the live map.
 * Deletion only removes the currently visited key, so every key present at
 * prune start is visited exactly once.
 *
 * @param bySource - The source-to-window registry. Mutated in place.
 * @param now - The server clock in milliseconds.
 */
export function pruneKeyedSourcesLinear(bySource: Map<string, SlidingWindow>, now: number): void {
  for (const [source, window] of bySource) {
    if (window.isEmpty(now)) {
      bySource.delete(source);
    }
  }
}

/**
 * Indexed alternative to the keyed prune: iterates a snapshot of the key set
 * by index instead of the live map iterator. No insertions happen during a
 * prune, so the snapshot holds exactly the keys the live iteration would
 * visit, the empty-window predicate is identical, and deletions land in the
 * same order.
 *
 * @param bySource - The source-to-window registry. Mutated in place.
 * @param now - The server clock in milliseconds.
 * @param snapshot - Optional key snapshot to reuse, avoiding a second copy.
 */
export function pruneKeyedSourcesIndexed(
  bySource: Map<string, SlidingWindow>,
  now: number,
  snapshot?: readonly string[],
): void {
  const keys = snapshot ?? Array.from(bySource.keys());
  for (const source of keys) {
    if (source === undefined) {
      continue;
    }
    const window = bySource.get(source);
    if (window !== undefined && window.isEmpty(now)) {
      bySource.delete(source);
    }
  }
}

/**
 * Indexed oldest-source eviction: deletes the first snapshot key still
 * present, which is the oldest surviving insertion and the same victim the
 * live-iterator eviction picks.
 *
 * @param bySource - The source-to-window registry. Mutated in place.
 * @param snapshot - Key snapshot taken before the prune, oldest first.
 */
export function evictOldestSourceIndexed(
  bySource: Map<string, SlidingWindow>,
  snapshot: readonly string[],
): void {
  for (const source of snapshot) {
    if (source === undefined) {
      continue;
    }
    if (bySource.has(source)) {
      bySource.delete(source);
      return;
    }
  }
}

/**
 * Registry of per-source sliding windows. Each source IP gets an independent
 * budget, so one flood cannot exhaust another client's allowance. The map is
 * bounded by evicting the oldest entry and dropping windows whose events aged out.
 */
export class KeyedRateLimiter {
  private readonly bySource = new Map<string, SlidingWindow>();

  constructor(
    private readonly makeWindow: () => SlidingWindow,
    private readonly maxSources = MAX_TRACKED_SOURCES,
  ) {}

  /** True when this source's window is full. */
  isFull(source: string, now: number): boolean {
    return this.windowFor(source, now).isFull(now);
  }

  /** Records one event for this source. */
  record(source: string, now: number): void {
    this.windowFor(source, now).record(now);
  }

  /** Admits one event for this source when its window has room. */
  take(source: string, now: number): boolean {
    return this.windowFor(source, now).take(now);
  }

  /** Number of source keys currently tracked (for observability and tests). */
  get size(): number {
    return this.bySource.size;
  }

  /** Drops sources whose window is empty at `now`. */
  prune(now: number): void {
    if (sweepFlags.useIndexedKeyedPrune) {
      pruneKeyedSourcesIndexed(this.bySource, now);
    } else {
      pruneKeyedSourcesLinear(this.bySource, now);
    }
  }

  private windowFor(source: string, now: number): SlidingWindow {
    const existing = this.bySource.get(source);
    if (existing) {
      return existing;
    }
    if (sweepFlags.useIndexedKeyedPrune) {
      return this.windowForIndexed(source, now);
    }
    this.prune(now);
    if (this.bySource.size >= this.maxSources) {
      const oldest = this.bySource.keys().next().value;
      if (oldest !== undefined) {
        this.bySource.delete(oldest);
      }
    }
    const window = this.makeWindow();
    this.bySource.set(source, window);
    return window;
  }

  /**
   * Index-based miss path: one key snapshot drives both the prune and the
   * oldest-source eviction, so the miss path allocates once.
   */
  private windowForIndexed(source: string, now: number): SlidingWindow {
    const snapshot = Array.from(this.bySource.keys());
    pruneKeyedSourcesIndexed(this.bySource, now, snapshot);
    if (this.bySource.size >= this.maxSources) {
      evictOldestSourceIndexed(this.bySource, snapshot);
    }
    const window = this.makeWindow();
    this.bySource.set(source, window);
    return window;
  }
}

/**
 * Generation-stamped entry of the indexed replay queue. The stored expiry
 * identifies the generation: when a key is deleted and re-recorded, the stale
 * queue entry no longer matches `seen` and is skipped instead of deleting or
 * stopping the walk early.
 */
export interface ReplayQueueEntry {
  key: string;
  expiresAt: number;
}

/** Mutable head cursor for the indexed replay queue. `head` counts consumed entries. */
export interface ReplayQueueCursor {
  head: number;
}

/**
 * Original replay prune: walks the map in insertion order and stops at the
 * first live entry, deleting every expired entry visited before it.
 *
 * @param seen - Remembered event ids to expiry times. Mutated in place.
 * @param now - The server clock in milliseconds.
 */
export function pruneReplayLinear(seen: Map<string, number>, now: number): void {
  for (const [key, expiresAt] of seen) {
    if (expiresAt > now) {
      return;
    }
    seen.delete(key);
  }
}

/**
 * Indexed alternative to the replay prune: walks a generation-stamped queue
 * of insertions by index instead of the live map iterator. Non-stale queue
 * entries appear in the same order as the map's insertion order, stale
 * entries are side-effect-free skips, and the walk stops at the first live
 * generation, so deletions match the linear prune exactly.
 *
 * @param seen - Remembered event ids to expiry times. Mutated in place.
 * @param queue - Insertion queue parallel to `seen`. Mutated in place.
 * @param cursor - The queue head cursor. Mutated in place.
 * @param now - The server clock in milliseconds.
 */
export function pruneReplayIndexed(
  seen: Map<string, number>,
  queue: ReplayQueueEntry[],
  cursor: ReplayQueueCursor,
  now: number,
): void {
  while (cursor.head < queue.length) {
    const entry = queue[cursor.head];
    if (entry === undefined) {
      break;
    }
    const current = seen.get(entry.key);
    if (current === undefined || current !== entry.expiresAt) {
      cursor.head += 1;
      continue;
    }
    if (current > now) {
      // Stop at the first live entry, but fall through to compaction:
      // under continuous traffic the dead prefix must be reclaimed here,
      // not only once the whole queue drains.
      break;
    }
    seen.delete(entry.key);
    cursor.head += 1;
  }
  if (cursor.head >= queue.length) {
    queue.length = 0;
    cursor.head = 0;
  } else if (cursor.head >= 1024 && cursor.head * 2 >= queue.length) {
    queue.splice(0, cursor.head);
    cursor.head = 0;
  }
}

/**
 * Remembers recent event ids per call so a replayed or duplicated event is refused.
 *
 * Entries live for MAX_EVENT_LIFETIME_MS from when they were recorded. Validation
 * caps every event's expiry at that lifetime, so an entry outlives any event it
 * could still be replayed as. State is in memory and per process only.
 */
@Injectable()
export class ReplayGuard {
  private readonly seen = new Map<string, number>();
  private readonly queue: ReplayQueueEntry[] = [];
  private readonly queueCursor: ReplayQueueCursor = { head: 0 };

  /**
   * Records an event id for a call, or reports that it was already seen.
   *
   * @param callId - The call or session the event belongs to.
   * @param eventId - The client-chosen unique event id.
   * @param now - The server clock in milliseconds.
   * @returns "accepted", "duplicate", or "full" when the guard is at capacity.
   */
  record(callId: string, eventId: string, now: number): "accepted" | "duplicate" | "full" {
    this.prune(now);
    const key = `${callId}:${eventId}`;
    if (this.seen.has(key)) {
      return "duplicate";
    }
    if (this.seen.size >= REPLAY_GUARD_CAPACITY) {
      return "full";
    }
    const expiresAt = now + MAX_EVENT_LIFETIME_MS;
    this.seen.set(key, expiresAt);
    if (sweepFlags.useIndexedReplayPrune) {
      this.queue.push({ key, expiresAt });
    }
    return "accepted";
  }

  /**
   * Reports whether an event id is still remembered for a call, without recording it.
   *
   * @param callId - The call or session the event belongs to.
   * @param eventId - The client-chosen unique event id.
   * @param now - The server clock in milliseconds.
   * @returns True when the event id is remembered and not yet expired.
   */
  has(callId: string, eventId: string, now: number): boolean {
    const expiresAt = this.seen.get(`${callId}:${eventId}`);
    return expiresAt !== undefined && expiresAt > now;
  }

  /** Drops entries whose retention ended. Insertion order is time order, so pruning stops at the first live entry. */
  private prune(now: number): void {
    if (sweepFlags.useIndexedReplayPrune) {
      pruneReplayIndexed(this.seen, this.queue, this.queueCursor, now);
    } else {
      pruneReplayLinear(this.seen, now);
    }
  }

  /** Number of event ids currently remembered. */
  get size(): number {
    return this.seen.size;
  }
}
