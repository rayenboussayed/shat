import {
  and,
  eq,
  gt,
  isNull,
} from "drizzle-orm";
import {
  devices,
  sessions,
} from "../db/db.ts";
import type { DatabaseService } from "../db/db.ts";
import type { Actor } from "./schemas.ts";

/** Transaction handle for the revalidation query, derived from the shared database type. */
export type ActiveActorTransaction = Parameters<
  Parameters<DatabaseService["db"]["transaction"]>[0]
>[0];

/**
 * Revalidates the actor's session and device inside the caller's transaction.
 *
 * Runs the exact sessions-plus-devices liveness check once: session id and
 * token hash match, session not revoked and not expired at `now`, device not
 * revoked. Returns the active device id projection, or undefined when
 * revalidation fails.
 */
export async function requireActiveActor(
  transaction: ActiveActorTransaction,
  actor: Actor,
  now: Date,
): Promise<{ id: string } | undefined> {
  const [activeActor] = await transaction
    .select({ id: devices.id })
    .from(sessions)
    .innerJoin(devices, eq(sessions.deviceId, devices.id))
    .where(
      and(
        eq(sessions.id, actor.sessionId),
        eq(sessions.tokenHash, actor.tokenHash),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
        isNull(devices.revokedAt),
      ),
    )
    .limit(1);
  return activeActor;
}
