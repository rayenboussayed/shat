import { Injectable } from "@nestjs/common";
import { and, eq, gt, isNull } from "drizzle-orm";
import { DatabaseService } from "../db/db.ts";
import {
  devices,
  sessions,
} from "../db/db.ts";
import { digestsEqual } from "../encoding.ts";
import { hashToken } from "../secrets.ts";
import type { SessionHeaders, Actor } from "./schemas.ts";

/** Resolves authenticated actors and active devices from session headers. */
@Injectable()
export class AuthService {
  constructor(private readonly database: DatabaseService) {}

  /** Extracts a session token from headers, rejecting mixed or oversized inputs. */
  getSessionToken(headers: SessionHeaders): string | undefined {
    const sessionHeader = headers["x-session-token"];
    const authorization = headers.authorization;
    if (sessionHeader !== undefined && authorization !== undefined) {
      return undefined;
    }
    if (sessionHeader !== undefined) {
      return sessionHeader.length > 0 && sessionHeader.length <= 1024 ? sessionHeader : undefined;
    }
    if (authorization === undefined) {
      return undefined;
    }

    const match = /^Bearer ([^\s]{1,1024})$/i.exec(authorization);
    return match?.[1];
  }

  /** Looks up an authenticated actor by session token. */
  async getAuthenticatedActor(headers: SessionHeaders): Promise<Actor | undefined> {
    const token = this.getSessionToken(headers);
    if (!token) {
      return undefined;
    }

    const tokenHash = hashToken(token);
    const db = this.database.db;
    const [session] = await db
      .select({
        sessionId: sessions.id,
        tokenHash: sessions.tokenHash,
        id: devices.id,
        userId: devices.userId,
      })
      .from(sessions)
      .innerJoin(devices, eq(sessions.deviceId, devices.id))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()),
          isNull(devices.revokedAt),
        ),
      )
      .limit(1);
    if (!session) {
      return undefined;
    }

    const storedHash = Buffer.from(session.tokenHash);
    if (!digestsEqual(storedHash, tokenHash)) {
      return undefined;
    }

    return { id: session.id, userId: session.userId, sessionId: session.sessionId, tokenHash };
  }

  /** Looks up an active (non-revoked) device. */
  async getActiveDevice(deviceId: string): Promise<{ id: string; userId: string } | undefined> {
    const db = this.database.db;
    const [device] = await db
      .select({ id: devices.id, userId: devices.userId })
      .from(devices)
      .where(and(eq(devices.id, deviceId), isNull(devices.revokedAt)))
      .limit(1);
    return device;
  }
}