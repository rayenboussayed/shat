import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
  PayloadTooLargeException,
  UnauthorizedException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { DatabaseService, attachments } from "../db/db.ts";
import { AuthService } from "../identity/auth.service.ts";
import type { Actor } from "../identity/schemas.ts";
import { digestsEqual, decodeCanonicalBase64, sha256 } from "../encoding.ts";
import { decodeBase64 } from "../secrets.ts";
import {
  ATTACHMENT_CAPABILITY_KEY,
  issueDownloadToken,
  verifyDownloadToken,
} from "./capability.ts";
import { ATTACHMENT_LIMITS } from "./schemas.ts";
import type {
  AttachmentCapability,
  AttachmentCreateBody,
  AttachmentCreated,
  SessionHeaders,
} from "./schemas.ts";
import { ATTACHMENT_STORAGE } from "./storage.ts";
import { parseIntervalMs } from "../interval.ts";
import type { AttachmentStorage } from "./storage.ts";

const PURGE_BATCH_SIZE = 100;
const DEFAULT_PURGE_INTERVAL_MS = 3_600_000;


/** Attachment upload, capability, download, deletion and purge of ciphertext blobs. */
@Injectable()
export class AttachmentsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AttachmentsService.name);
  private purgeTimer: NodeJS.Timeout | undefined;
  private purgeInFlight: Promise<number> | undefined;

  constructor(
    private readonly database: DatabaseService,
    private readonly auth: AuthService,
    @Inject(ATTACHMENT_STORAGE) private readonly storage: AttachmentStorage,
    @Inject(ATTACHMENT_CAPABILITY_KEY) private readonly capabilityKey: Buffer,
  ) {}

  /** Starts the periodic expired-attachment purge unless disabled by env. */
  onModuleInit(): void {
    const intervalMs = parseIntervalMs(process.env.ATTACHMENT_PURGE_INTERVAL_MS, DEFAULT_PURGE_INTERVAL_MS);
    if (intervalMs === 0) {
      return;
    }
    this.purgeTimer = setInterval(() => {
      if (this.purgeInFlight !== undefined) {
        return;
      }
      this.purgeInFlight = this.purgeExpired()
        .catch((error: unknown) => {
          this.logger.warn(
            `attachment purge failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
          );
          return 0;
        })
        .finally(() => {
          this.purgeInFlight = undefined;
        });
    }, intervalMs);
    this.purgeTimer.unref();
  }

  /** Stops the purge timer and waits for any in-flight purge to finish. */
  async onModuleDestroy(): Promise<void> {
    if (this.purgeTimer !== undefined) {
      clearInterval(this.purgeTimer);
      this.purgeTimer = undefined;
    }
    await this.purgeInFlight?.catch(() => undefined);
  }

  /**
   * Stores a ciphertext blob owned by the session's device after checking its size,
   * digest, expiry and the owner's quota.
   */
  async create(headers: SessionHeaders, body: AttachmentCreateBody): Promise<AttachmentCreated> {
    const actor = await this.requireActor(headers);
    const ciphertext = decodeCanonicalBase64(body.ciphertext);
    if (!ciphertext) {
      throw new BadRequestException("The ciphertext is invalid");
    }
    if (ciphertext.length > ATTACHMENT_LIMITS.maxCiphertextBytes) {
      throw new PayloadTooLargeException("The ciphertext exceeds the size limit");
    }
    const digest = sha256(ciphertext);
    this.verifyDigest(digest, body.digestSha256);
    const expiresAt = this.parseExpiry(body.expiresAt, Date.now());

    const id = randomUUID();
    const storageKey = randomUUID();
    await this.storage.write(storageKey, ciphertext);
    try {
      await this.insertWithinQuota({
        id,
        ownerDeviceId: actor.id,
        storageKey,
        sizeBytes: ciphertext.length,
        contentType: body.contentType,
        digest,
        expiresAt,
      });
    } catch (error) {
      await this.discardBlob(storageKey);
      throw error;
    }
    return { id, expiresAt: expiresAt.toISOString() };
  }

  /** Issues a short-lived download capability for an attachment the caller owns. */
  async createCapability(headers: SessionHeaders, id: string): Promise<AttachmentCapability> {
    const actor = await this.requireActor(headers);
    const row = await this.findOwnedLive(actor, id);
    const nowMs = Date.now();
    if (row.expiresAt.getTime() <= nowMs) {
      throw new NotFoundException("The requested resource was not found");
    }
    const tokenExpiresAt = Math.min(nowMs + ATTACHMENT_LIMITS.downloadTokenTtlMs, row.expiresAt.getTime());
    return {
      id,
      downloadToken: issueDownloadToken(this.capabilityKey, id, tokenExpiresAt),
      downloadTokenExpiresAt: new Date(tokenExpiresAt).toISOString(),
    };
  }

  /** Returns the ciphertext for a valid, unexpired capability, re-checking its digest. */
  async download(token: string): Promise<Buffer> {
    const attachmentId = verifyDownloadToken(this.capabilityKey, token, Date.now());
    if (!attachmentId) {
      throw new UnauthorizedException("The download capability is invalid or expired");
    }
    const row = await this.findLive(attachmentId);
    if (!row) {
      throw new NotFoundException("The requested resource was not found");
    }
    const bytes = await this.storage.read(row.storageKey);
    if (!bytes) {
      throw new NotFoundException("The requested resource was not found");
    }
    if (!digestsEqual(sha256(bytes), row.digestSha256)) {
      throw new InternalServerErrorException("The stored ciphertext could not be verified");
    }
    return bytes;
  }

  /** Deletes an attachment the caller owns: marks it, removes the blob, then the row. */
  async remove(headers: SessionHeaders, id: string): Promise<void> {
    const actor = await this.requireActor(headers);
    const row = await this.findOwnedLive(actor, id);
    await this.database.db
      .update(attachments)
      .set({ deletedAt: new Date() })
      .where(and(eq(attachments.id, id), eq(attachments.ownerDeviceId, actor.id)));
    await this.storage.remove(row.storageKey);
    await this.database.db.delete(attachments).where(eq(attachments.id, id));
  }

  /**
   * Removes a batch of expired or deleted attachments in expiry order, blob first.
   * A blob that fails to remove leaves its row for the next run without holding back
   * the rest of the batch. Runs periodically via onModuleInit (see
   * ATTACHMENT_PURGE_INTERVAL_MS) and is also called directly by tests.
   *
   * @returns The number of attachments purged in this batch.
   */
  async purgeExpired(now: Date = new Date()): Promise<number> {
    const db = this.database.db;
    const due = await db
      .select({ id: attachments.id, storageKey: attachments.storageKey })
      .from(attachments)
      .where(or(isNotNull(attachments.deletedAt), lte(attachments.expiresAt, now)))
      .orderBy(asc(attachments.expiresAt))
      .limit(PURGE_BATCH_SIZE);
    if (due.length === 0) {
      return 0;
    }
    const removals = await Promise.allSettled(due.map((row) => this.storage.remove(row.storageKey)));
    const purgedIds = due
      .filter((_, index) => removals[index]?.status === "fulfilled")
      .map((row) => row.id);
    if (purgedIds.length > 0) {
      await db.delete(attachments).where(inArray(attachments.id, purgedIds));
    }
    const failed = removals.length - purgedIds.length;
    if (failed > 0) {
      this.logger.warn(`${failed} attachment blob(s) could not be removed and remain for the next purge`);
    }
    return purgedIds.length;
  }

  private async requireActor(headers: SessionHeaders): Promise<Actor> {
    const actor = await this.auth.getAuthenticatedActor(headers);
    if (!actor) {
      throw new UnauthorizedException("Authentication is required");
    }
    return actor;
  }

  private verifyDigest(digest: Uint8Array, encodedDigest: string): void {
    const expected = decodeBase64(encodedDigest, 32);
    if (!expected) {
      throw new BadRequestException("The digest is invalid");
    }
    if (!digestsEqual(digest, expected)) {
      throw new BadRequestException("The digest does not match the ciphertext");
    }
  }

  private parseExpiry(value: string, nowMs: number): Date {
    const expiresAt = new Date(value);
    const expiryMs = expiresAt.getTime();
    if (
      Number.isNaN(expiryMs) ||
      expiryMs <= nowMs ||
      expiryMs > nowMs + ATTACHMENT_LIMITS.maxRetentionMs
    ) {
      throw new BadRequestException("The expiry is invalid");
    }
    return expiresAt;
  }

  private async insertWithinQuota(record: {
    id: string;
    ownerDeviceId: string;
    storageKey: string;
    sizeBytes: number;
    contentType: string;
    digest: Buffer;
    expiresAt: Date;
  }): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${record.ownerDeviceId}::text, 0))`,
      );
      const now = new Date();
      const [usage] = await tx
        .select({ total: sql<string>`coalesce(sum(${attachments.sizeBytes}), 0)::text` })
        .from(attachments)
        .where(
          and(
            eq(attachments.ownerDeviceId, record.ownerDeviceId),
            isNull(attachments.deletedAt),
            gt(attachments.expiresAt, now),
          ),
        );
      if (Number(usage?.total ?? 0) + record.sizeBytes > ATTACHMENT_LIMITS.maxOwnerBytes) {
        throw new PayloadTooLargeException("The attachment quota is exhausted");
      }
      await tx.insert(attachments).values({
        id: record.id,
        ownerDeviceId: record.ownerDeviceId,
        storageKey: record.storageKey,
        sizeBytes: record.sizeBytes,
        contentType: record.contentType,
        digestSha256: record.digest,
        createdAt: new Date(),
        expiresAt: record.expiresAt,
      });
    });
  }

  private async findOwnedLive(actor: Actor, id: string): Promise<typeof attachments.$inferSelect> {
    const [row] = await this.database.db
      .select()
      .from(attachments)
      .where(
        and(
          eq(attachments.id, id),
          eq(attachments.ownerDeviceId, actor.id),
          isNull(attachments.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException("The requested resource was not found");
    }
    return row;
  }

  private async findLive(id: string): Promise<typeof attachments.$inferSelect | undefined> {
    const [row] = await this.database.db
      .select()
      .from(attachments)
      .where(
        and(
          eq(attachments.id, id),
          isNull(attachments.deletedAt),
          gt(attachments.expiresAt, new Date()),
        ),
      )
      .limit(1);
    return row;
  }

  private async discardBlob(storageKey: string): Promise<void> {
    await this.storage.remove(storageKey).catch(() => {
      this.logger.warn("An unreferenced attachment blob could not be removed");
    });
  }
}
