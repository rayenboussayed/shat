import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { buildApp } from "../../src/app.js";
import { AppModule } from "../../src/app.module.js";
import { AuthService } from "../../src/identity/auth.service.js";
import { DatabaseService } from "../../src/db/db.js";
import { mailboxMessages, conversations, conversationMembers, deliveryReceipts } from "../../src/db/db.js";
import {
  exceedsMailboxQuota,
  MailboxService,
  MAILBOX_MAX_QUEUED_BYTES,
  MAILBOX_MAX_QUEUED_MESSAGES,
} from "../../src/mailbox/mailbox.service.js";
import { checkConversationAccess, type MailboxDatabase } from "../../src/mailbox/access.js";

const validToken = randomBytes(32).toString("base64url");
const recipientToken = randomBytes(32).toString("base64url");
const validDeviceId = randomUUID();
const validUserId = randomUUID();
const validSessionId = randomUUID();
const recipientDeviceId = randomUUID();

const mockMessageRow = {
  id: randomUUID(),
  recipientDeviceId,
  conversationId: null,
  senderDeviceId: validDeviceId,
  envelope: Buffer.alloc(4),
  enqueuedAt: new Date(),
  expiresAt: new Date(Date.now() + 60_000),
  status: "queued",
  ackedAt: null,
  attemptCount: 0,
};

const mockAuth = {
  getAuthenticatedActor: async (headers: { authorization?: string }) => {
    if (headers.authorization === `Bearer ${validToken}`) {
      return { id: validDeviceId, userId: validUserId, sessionId: validSessionId, tokenHash: Buffer.alloc(0) };
    }
    if (headers.authorization === `Bearer ${recipientToken}`) {
      return { id: recipientDeviceId, userId: validUserId, sessionId: validSessionId, tokenHash: Buffer.alloc(0) };
    }
    return undefined;
  },
  getActiveDevice: async (id: string) => ({ id, userId: validUserId }),
};

const mockDb = {
  select: () => ({
    from: (table: unknown) => ({
      where: () => ({
        limit: async () => {
          if (table === mailboxMessages) return [mockMessageRow];
          if (table === conversations) return [{ id: randomUUID() }];
          if (table === conversationMembers) return [];
          if (table === deliveryReceipts) return [];
          return [];
        },
        orderBy: () => ({
          limit: async () => {
            if (table === mailboxMessages) return [mockMessageRow];
            return [];
          },
        }),
      }),
      innerJoin: () => ({
        where: () => ({
          limit: async () => [],
          orderBy: () => ({ limit: async () => [], offset: async () => [] }),
          offset: async () => [],
        }),
      }),
      leftJoin: () => ({
        leftJoin: () => ({
          where: () => ({
            limit: async () => [
              { id: randomUUID(), actorMembership: null, recipientMembership: null },
            ],
          }),
        }),
      }),
    }),
  }),
  transaction: async (callback: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      execute: async () => undefined,
      insert: () => ({
        values: (value: { id?: string }) =>
          Object.assign(Promise.resolve(undefined), {
            onConflictDoNothing: () => ({
              returning: async () => (value.id ? [{ id: value.id }] : []),
            }),
          }),
      }),
      update: () => ({ set: () => ({ where: async () => undefined }) }),
      select: () => ({
        from: (table: unknown) => ({
          where: () => ({
            limit: () => {
              const rows = (async () => {
                if (table === mailboxMessages) return [mockMessageRow];
                if (table === conversations) return [{ id: randomUUID() }];
                if (table === conversationMembers) return [];
                if (table === deliveryReceipts) return [];
                return [];
              })();
              return Object.assign(rows, { for: async () => rows });
            },
          }),
        }),
      }),
    };
    await callback(tx);
    return undefined;
  },
  onApplicationShutdown: async () => undefined,
};

describe("Mailbox and conversation routes (DB-free)", () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ db: mockDb, onApplicationShutdown: async () => undefined })
      .overrideProvider(AuthService)
      .useValue(mockAuth)
      .compile();
    app = moduleRef.createNestApplication(new FastifyAdapter(buildApp()));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("rejects conversation creation without authentication", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/conversations",
      payload: { recipientDeviceId },
    });
    expect(response.statusCode).toBe(401);
  });

  it("rejects a self-conversation", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/conversations",
      headers: { authorization: `Bearer ${validToken}` },
      payload: { recipientDeviceId: validDeviceId },
    });
    expect(response.statusCode).toBe(400);
  });

  it("rejects invalid UUIDs in conversation creation", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/conversations",
      headers: { authorization: `Bearer ${validToken}` },
      payload: { recipientDeviceId: "not-a-uuid" },
    });
    expect(response.statusCode).toBe(400);
  });

  it("creates a conversation when authenticated", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/conversations",
      headers: { authorization: `Bearer ${validToken}` },
      payload: { recipientDeviceId },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().conversationId).toEqual(expect.any(String));
  });

  it("rejects mailbox submission without authentication", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/mailbox",
      payload: {
        recipientDeviceId,
        envelope: Buffer.alloc(4).toString("base64"),
        expiry: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    expect(response.statusCode).toBe(401);
  });

  it("rejects an invalid envelope", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/mailbox",
      headers: { authorization: `Bearer ${validToken}` },
      payload: {
        recipientDeviceId,
        envelope: "!!!",
        expiry: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    expect(response.statusCode).toBe(400);
  });

  it("rejects mailboxes with an already-expired or far-future expiry", async () => {
    const expired = await app.inject({
      method: "POST",
      url: "/mailbox",
      headers: { authorization: `Bearer ${validToken}` },
      payload: {
        recipientDeviceId,
        envelope: Buffer.alloc(4).toString("base64"),
        expiry: new Date(Date.now() - 1000).toISOString(),
      },
    });
    const farFuture = await app.inject({
      method: "POST",
      url: "/mailbox",
      headers: { authorization: `Bearer ${validToken}` },
      payload: {
        recipientDeviceId,
        envelope: Buffer.alloc(4).toString("base64"),
        expiry: new Date(Date.now() + 31 * 24 * 60 * 60 * 1000).toISOString(),
      },
    });

    expect(expired.statusCode).toBe(400);
    expect(expired.json()).toMatchObject({ message: "The expiry is invalid" });
    expect(farFuture.statusCode).toBe(400);
    expect(farFuture.json()).toMatchObject({ message: "The expiry is invalid" });
  });

  it("submits a mailbox envelope when authenticated", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/mailbox",
      headers: { authorization: `Bearer ${validToken}` },
      payload: {
        recipientDeviceId,
        envelope: Buffer.alloc(4).toString("base64"),
        expiry: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().status).toBe("queued");
  });

  it("rejects mailbox poll without authentication", async () => {
    const response = await app.inject({ method: "GET", url: "/mailbox" });
    expect(response.statusCode).toBe(401);
  });

  it("rejects delivery receipts without authentication", async () => {
    const response = await app.inject({ method: "GET", url: "/delivery/receipts" });
    expect(response.statusCode).toBe(401);
  });

  it("keeps the mailbox error envelope free of requestId", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/mailbox",
      payload: {},
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).not.toHaveProperty("requestId");
  });

  it("polls queued envelopes for the recipient device", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/mailbox",
      headers: { authorization: `Bearer ${recipientToken}` },
    });
    expect(response.statusCode).toBe(200);
    expect(Array.isArray(response.json().messages)).toBe(true);
  });

  it("acknowledges a mailbox message idempotently", async () => {
    const first = await app.inject({
      method: "POST",
      url: `/mailbox/${mockMessageRow.id}/ack`,
      headers: { authorization: `Bearer ${recipientToken}` },
      payload: { state: "read" },
    });
    const second = await app.inject({
      method: "POST",
      url: `/mailbox/${mockMessageRow.id}/ack`,
      headers: { authorization: `Bearer ${recipientToken}` },
      payload: { state: "read" },
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
  });

  it("rejects mailbox submission when recipient is not a conversation member", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/mailbox",
      headers: { authorization: `Bearer ${validToken}` },
      payload: {
        recipientDeviceId,
        envelope: Buffer.alloc(4).toString("base64"),
        expiry: new Date(Date.now() + 60_000).toISOString(),
        conversationId: randomUUID(),
      },
    });
    expect(response.statusCode).toBe(403);
  });

  it("answers 413 when the fake database reports an exhausted recipient quota", async () => {
    const usageDb = {
      ...mockDb,
      transaction: async (callback: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          execute: async () => undefined,
          select: (fields?: object) => ({
            from: () => ({
              where: () => ({
                limit: async () =>
                  fields && "count" in fields
                    ? [{ count: String(MAILBOX_MAX_QUEUED_MESSAGES), bytes: "0" }]
                    : [],
              }),
            }),
          }),
          insert: () => ({ values: async () => undefined }),
        };
        await callback(tx);
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ db: usageDb, onApplicationShutdown: async () => undefined })
      .overrideProvider(AuthService)
      .useValue(mockAuth)
      .compile();
    const quotaApp: NestFastifyApplication = moduleRef.createNestApplication(new FastifyAdapter(buildApp()));
    await quotaApp.init();
    try {
      const response = await quotaApp.inject({
        method: "POST",
        url: "/mailbox",
        headers: { authorization: `Bearer ${validToken}` },
        payload: {
          recipientDeviceId,
          envelope: Buffer.alloc(4, 5).toString("base64"),
          expiry: new Date(Date.now() + 60_000).toISOString(),
        },
      });
      expect(response.statusCode).toBe(413);
      expect(response.json()).toMatchObject({ error: "Payload Too Large" });
    } finally {
      await quotaApp.close();
    }
  });

  it("never returns an expired queued message from poll", async () => {
    const expiredRow = { ...mockMessageRow, id: randomUUID(), expiresAt: new Date(Date.now() - 5_000) };
    const liveRow = { ...mockMessageRow, id: randomUUID(), expiresAt: new Date(Date.now() + 60_000) };
    const pollDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            orderBy: () => ({
              limit: async () => [expiredRow, liveRow],
            }),
          }),
        }),
      }),
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ db: pollDb, onApplicationShutdown: async () => undefined })
      .overrideProvider(AuthService)
      .useValue(mockAuth)
      .compile();
    const pollApp: NestFastifyApplication = moduleRef.createNestApplication(new FastifyAdapter(buildApp()));
    await pollApp.init();
    try {
      const response = await pollApp.inject({
        method: "GET",
        url: "/mailbox",
        headers: { authorization: `Bearer ${recipientToken}` },
      });
      expect(response.statusCode).toBe(200);
      const messages = response.json<{ messages: { id: string }[] }>().messages;
      expect(messages).toHaveLength(1);
      expect(messages[0]?.id).toBe(liveRow.id);
    } finally {
      await pollApp.close();
    }
  });
});

describe("conversation access gate (single-join)", () => {
  const conversationId = randomUUID();
  const accessDbFor = (
    row: { id: string; actorMembership: string | null; recipientMembership: string | null } | undefined,
  ): MailboxDatabase => {
    const db = {
      select: () => ({
        from: () => ({
          leftJoin: () => ({
            leftJoin: () => ({
              where: () => ({ limit: async () => (row ? [row] : []) }),
            }),
          }),
        }),
      }),
    };
    return db as unknown as MailboxDatabase;
  };

  it("reports ok only when both memberships are present", async () => {
    const db = accessDbFor({
      id: conversationId,
      actorMembership: conversationId,
      recipientMembership: conversationId,
    });
    await expect(checkConversationAccess(db, conversationId, validDeviceId, recipientDeviceId)).resolves.toBe("ok");
  });

  it("reports a missing conversation when the join returns no row", async () => {
    await expect(
      checkConversationAccess(accessDbFor(undefined), conversationId, validDeviceId, recipientDeviceId),
    ).resolves.toBe("conversation-missing");
  });

  it("reports sender-not-member when only the actor membership is absent", async () => {
    const db = accessDbFor({ id: conversationId, actorMembership: null, recipientMembership: conversationId });
    await expect(checkConversationAccess(db, conversationId, validDeviceId, recipientDeviceId)).resolves.toBe(
      "sender-not-member",
    );
  });

  it("reports sender-not-member first when both memberships are absent", async () => {
    const db = accessDbFor({ id: conversationId, actorMembership: null, recipientMembership: null });
    await expect(checkConversationAccess(db, conversationId, validDeviceId, recipientDeviceId)).resolves.toBe(
      "sender-not-member",
    );
  });

  it("reports recipient-not-member when only the recipient membership is absent", async () => {
    const db = accessDbFor({ id: conversationId, actorMembership: conversationId, recipientMembership: null });
    await expect(checkConversationAccess(db, conversationId, validDeviceId, recipientDeviceId)).resolves.toBe(
      "recipient-not-member",
    );
  });
});

describe("mailbox acknowledgement transaction branches", () => {
  const ackDbFor = (options: {
    message: {
      id: string;
      recipientDeviceId: string;
      senderDeviceId: string;
      status: string;
    } | null;
    receiptSelects: { id: string; state: string; receiptAt: Date }[][];
    insertReturns: { id: string }[];
  }): { service: MailboxService; writes: () => { updates: number; inserts: number } } => {
    let receiptSelects = 0;
    let updates = 0;
    let inserts = 0;
    const rowsWithFor = (rows: unknown[]): Promise<unknown[]> & { for: () => Promise<unknown[]> } =>
      Object.assign(Promise.resolve(rows), { for: async () => rows });
    const tx = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => ({
            // Non-async so the returned promise also carries .for("update"),
            // matching the lock chain the service calls on the message read.
            limit: () => {
              if (table === mailboxMessages) {
                return rowsWithFor(options.message ? [options.message] : []);
              }
              if (table === deliveryReceipts) {
                const rows = options.receiptSelects[receiptSelects] ?? [];
                receiptSelects += 1;
                return rowsWithFor(rows);
              }
              return rowsWithFor([]);
            },
          }),
        }),
      }),
      update: () => ({
        set: () => ({
          where: async () => {
            updates += 1;
          },
        }),
      }),
      insert: () => ({
        values: () => {
          inserts += 1;
          return {
            onConflictDoNothing: () => ({
              returning: async () => options.insertReturns,
            }),
          };
        },
      }),
    };
    const db = {
      transaction: async (callback: (txArg: typeof tx) => Promise<unknown>) => {
        await callback(tx);
        return undefined;
      },
    };
    const service = new MailboxService(
      { db, onApplicationShutdown: async () => undefined } as unknown as DatabaseService,
      mockAuth as unknown as AuthService,
    );
    return { service, writes: () => ({ updates, inserts }) };
  };

  const ackHeaders = { authorization: `Bearer ${recipientToken}` };
  const queuedMessage = {
    id: randomUUID(),
    recipientDeviceId,
    senderDeviceId: validDeviceId,
    status: "queued",
  };

  it("returns 404 when the message does not exist inside the transaction", async () => {
    const { service, writes } = ackDbFor({ message: null, receiptSelects: [], insertReturns: [] });
    const result = await service.ackMessage(ackHeaders, { id: randomUUID() }, { state: "delivered" });
    expect(result.status).toBe(404);
    expect(writes()).toEqual({ updates: 0, inserts: 0 });
  });

  it("returns 403 when the actor is not the recipient", async () => {
    const { service, writes } = ackDbFor({
      message: { ...queuedMessage, recipientDeviceId: randomUUID() },
      receiptSelects: [],
      insertReturns: [],
    });
    const result = await service.ackMessage(ackHeaders, { id: queuedMessage.id }, { state: "delivered" });
    expect(result.status).toBe(403);
    expect(writes()).toEqual({ updates: 0, inserts: 0 });
  });

  it("falls back to the conflicting receipt when the insert loses the race", async () => {
    const conflictReceipt = { id: randomUUID(), state: "delivered", receiptAt: new Date() };
    const { service } = ackDbFor({
      message: queuedMessage,
      receiptSelects: [[], [conflictReceipt]],
      insertReturns: [],
    });
    const result = await service.ackMessage(ackHeaders, { id: queuedMessage.id }, { state: "delivered" });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ receipt: { id: conflictReceipt.id, state: "delivered" } });
  });

  it("returns 500 when no receipt can be read or inserted", async () => {
    const { service, writes } = ackDbFor({
      message: queuedMessage,
      receiptSelects: [[], []],
      insertReturns: [],
    });
    const result = await service.ackMessage(ackHeaders, { id: queuedMessage.id }, { state: "delivered" });
    expect(result.status).toBe(500);
    // Current semantics: the acked status update commits inside the
    // transaction before receipt resolution, so a receipt failure still
    // leaves the message acked. The mock cannot roll back; this asserts
    // the write was attempted, documenting the behaviour.
    expect(writes().updates).toBeGreaterThan(0);
  });

  it("inserts and returns a fresh receipt when none exists", async () => {
    const insertedId = randomUUID();
    const { service, writes } = ackDbFor({
      message: queuedMessage,
      receiptSelects: [[]],
      insertReturns: [{ id: insertedId }],
    });
    const result = await service.ackMessage(ackHeaders, { id: queuedMessage.id }, { state: "read" });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ receipt: { id: insertedId, state: "read" } });
    expect(writes().inserts).toBe(1);
  });

  it("upgrades an existing delivered receipt to read", async () => {
    const existing = { id: randomUUID(), state: "delivered", receiptAt: new Date() };
    const { service, writes } = ackDbFor({
      message: queuedMessage,
      receiptSelects: [[existing]],
      insertReturns: [],
    });
    const result = await service.ackMessage(ackHeaders, { id: queuedMessage.id }, { state: "read" });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ receipt: { id: existing.id, state: "read" } });
    // Message ack update plus receipt upgrade update.
    expect(writes().updates).toBe(2);
    expect(writes().inserts).toBe(0);
  });
});

describe("expired mailbox sweep", () => {
  const sweepServiceFor = (dueBatches: { id: string }[][], transitionedBatches: { id: string }[][]) => {
    let updateCalls = 0;
    let selects = 0;
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({
            orderBy: () => ({
              limit: async () => {
                const batch = dueBatches[selects] ?? [];
                selects += 1;
                return batch;
              },
            }),
          }),
        }),
      }),
      update: () => ({
        set: () => ({
          where: () => ({
            returning: async () => {
              const batch = transitionedBatches[updateCalls] ?? [];
              updateCalls += 1;
              return batch;
            },
          }),
        }),
      }),
    };
    const service = new MailboxService(
      { db, onApplicationShutdown: async () => undefined } as unknown as DatabaseService,
      mockAuth as unknown as AuthService,
    );
    return { service, updateCalls: () => updateCalls };
  };

  const ids = (count: number): { id: string }[] =>
    Array.from({ length: count }, () => ({ id: randomUUID() }));

  it("transitions the due batch and returns the transitioned count", async () => {
    const fresh = sweepServiceFor([ids(2)], [ids(2)]);
    await expect(fresh.service.sweepExpiredMessages(new Date())).resolves.toBe(2);
    expect(fresh.updateCalls()).toBe(1);
  });

  it("returns zero without updating when nothing is due", async () => {
    const fresh = sweepServiceFor([[]], []);
    await expect(fresh.service.sweepExpiredMessages(new Date())).resolves.toBe(0);
    expect(fresh.updateCalls()).toBe(0);
  });

  it("drains full batches until a short batch, bounded per run", async () => {
    const drained = sweepServiceFor([ids(500), ids(2)], [ids(500), ids(2)]);
    await expect(drained.service.sweepExpiredMessages(new Date())).resolves.toBe(502);
    expect(drained.updateCalls()).toBe(2);

    const capped = sweepServiceFor(
      Array.from({ length: 25 }, () => ids(500)),
      Array.from({ length: 25 }, () => ids(500)),
    );
    await expect(capped.service.sweepExpiredMessages(new Date())).resolves.toBe(10_000);
    expect(capped.updateCalls()).toBe(20);
  });

  it("starts no timer when disabled and clears it on destroy", async () => {
    const previous = process.env.MAILBOX_SWEEP_INTERVAL_MS;
    try {
      process.env.MAILBOX_SWEEP_INTERVAL_MS = "0";
      const disabled = sweepServiceFor([[]], []).service;
      disabled.onModuleInit();
      expect((disabled as unknown as { sweepTimer?: unknown }).sweepTimer).toBeUndefined();

      process.env.MAILBOX_SWEEP_INTERVAL_MS = "60000";
      const enabled = sweepServiceFor([[]], []).service;
      enabled.onModuleInit();
      expect((enabled as unknown as { sweepTimer?: unknown }).sweepTimer).toBeDefined();
      await enabled.onModuleDestroy();
      expect((enabled as unknown as { sweepTimer?: unknown }).sweepTimer).toBeUndefined();
    } finally {
      if (previous === undefined) {
        delete process.env.MAILBOX_SWEEP_INTERVAL_MS;
      } else {
        process.env.MAILBOX_SWEEP_INTERVAL_MS = previous;
      }
    }
  });

  it("ticks the sweep, skips overlapping ticks, and stops after destroy", async () => {
    const previous = process.env.MAILBOX_SWEEP_INTERVAL_MS;
    vi.useFakeTimers();
    try {
      process.env.MAILBOX_SWEEP_INTERVAL_MS = "1000";
      const { service } = sweepServiceFor([[]], []);
      let release: (count: number) => void = () => undefined;
      const pending = new Promise<number>((resolve) => {
        release = resolve;
      });
      const spy = vi.spyOn(service, "sweepExpiredMessages").mockImplementation(() => pending);
      service.onModuleInit();
      await vi.advanceTimersByTimeAsync(1000);
      expect(spy).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(3000);
      expect(spy).toHaveBeenCalledTimes(1);
      release(0);
      await Promise.resolve();
      await Promise.resolve();
      await service.onModuleDestroy();
      await vi.advanceTimersByTimeAsync(5000);
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    } finally {
      vi.useRealTimers();
      if (previous === undefined) {
        delete process.env.MAILBOX_SWEEP_INTERVAL_MS;
      } else {
        process.env.MAILBOX_SWEEP_INTERVAL_MS = previous;
      }
    }
  });

  it("survives a failing sweep tick and runs again on the next tick", async () => {
    const previous = process.env.MAILBOX_SWEEP_INTERVAL_MS;
    vi.useFakeTimers();
    try {
      process.env.MAILBOX_SWEEP_INTERVAL_MS = "1000";
      const { service } = sweepServiceFor([[]], []);
      const spy = vi
        .spyOn(service, "sweepExpiredMessages")
        .mockRejectedValueOnce(new Error("db unavailable"))
        .mockResolvedValue(0);
      service.onModuleInit();
      await vi.advanceTimersByTimeAsync(1000);
      expect(spy).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(spy).toHaveBeenCalledTimes(2);
      await service.onModuleDestroy();
      spy.mockRestore();
    } finally {
      vi.useRealTimers();
      if (previous === undefined) {
        delete process.env.MAILBOX_SWEEP_INTERVAL_MS;
      } else {
        process.env.MAILBOX_SWEEP_INTERVAL_MS = previous;
      }
    }
  });
});

describe("recipient quota bounds", () => {
  it("admits usage under both bounds", () => {
    expect(exceedsMailboxQuota(MAILBOX_MAX_QUEUED_MESSAGES - 1, MAILBOX_MAX_QUEUED_BYTES - 1)).toBe(false);
  });

  it("refuses at the message bound and past the envelope-byte bound", () => {
    expect(exceedsMailboxQuota(MAILBOX_MAX_QUEUED_MESSAGES, 0)).toBe(true);
    expect(exceedsMailboxQuota(0, MAILBOX_MAX_QUEUED_BYTES + 1)).toBe(true);
  });
});
