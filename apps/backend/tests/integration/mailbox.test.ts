import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import { randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertSession } from "./db-helpers.ts";

// buildApp and AppModule are imported dynamically in beforeAll.

const databaseUrl = process.env.DATABASE_URL;
const actorToken = randomBytes(32).toString("base64url");
const recipientToken = randomBytes(32).toString("base64url");
const userId = randomUUID();
const actorDeviceId = randomUUID();
const recipientDeviceId = randomUUID();
const quotaDeviceId = randomUUID();
const quotaToken = randomBytes(32).toString("base64url");

describe("Mailbox routes", () => {
  let app: NestFastifyApplication;
  let adminPool: Pool | undefined;
  let client: PoolClient | undefined;
  let schemaName: string | undefined;
  let schemaCreated = false;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    if (databaseUrl) {
      adminPool = new Pool({ connectionString: databaseUrl });
      client = await adminPool.connect();
      schemaName = `shat_p5_${randomUUID().replaceAll("-", "")}`;
      await client.query(`CREATE SCHEMA "${schemaName}"`);
      schemaCreated = true;
      await client.query(`SET search_path TO "${schemaName}", public`);
      // Apply every migration in filename order so this schema matches a
      // migrated database, including the delivery_receipts unique index.
      const migrationsDir = new URL("../../drizzle/", import.meta.url);
      const migrationFiles = (await readdir(migrationsDir))
        .filter((file) => file.endsWith(".sql"))
        .sort();
      for (const file of migrationFiles) {
        const migration = await readFile(new URL(file, migrationsDir), "utf8");
        await client.query(migration);
      }

      await client.query(
        `INSERT INTO users (id, created_at, status) VALUES ($1, now(), 'active')`,
        [userId],
      );
      await client.query(
        `INSERT INTO devices (id, user_id, created_at, last_seen_at, revoked_at)
         VALUES ($1, $4, now(), now(), NULL), ($2, $4, now(), now(), NULL), ($3, $4, now(), now(), NULL)`,
        [actorDeviceId, recipientDeviceId, quotaDeviceId, userId],
      );
      await insertSession(client, actorDeviceId, actorToken);
      await insertSession(client, recipientDeviceId, recipientToken);
      await insertSession(client, quotaDeviceId, quotaToken);

      const runtimeUrl = new URL(databaseUrl);
      runtimeUrl.searchParams.set("options", `-c search_path=${schemaName},public`);
      process.env.DATABASE_URL = runtimeUrl.toString();
    }

    const { buildApp } = await import("../../src/app.js");
    const { AppModule } = await import("../../src/app.module.js");
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication(new FastifyAdapter(buildApp()));
    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app.close();
    const { closeIdentityDatabase } = await import("../../src/db/db.js");
    await closeIdentityDatabase();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    try {
      if (client && schemaCreated && schemaName) {
        await client.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      }
    } finally {
      client?.release();
      await adminPool?.end();
    }
  });

  it.skipIf(!databaseUrl)("creates a direct conversation", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/conversations",
      headers: { authorization: `Bearer ${actorToken}` },
      payload: { recipientDeviceId },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().conversationId).toEqual(expect.any(String));
  });

  it.skipIf(!databaseUrl)("lists conversations for the actor", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/conversations",
      headers: { authorization: `Bearer ${actorToken}` },
    });
    expect(response.statusCode).toBe(200);
    expect(Array.isArray(response.json().conversations)).toBe(true);
  });

  it.skipIf(!databaseUrl)("submits a mailbox envelope", async () => {
    const conversation = await app.inject({
      method: "POST",
      url: "/conversations",
      headers: { authorization: `Bearer ${actorToken}` },
      payload: { recipientDeviceId },
    });
    const conversationId = conversation.json().conversationId;
    const response = await app.inject({
      method: "POST",
      url: "/mailbox",
      headers: { authorization: `Bearer ${actorToken}` },
      payload: {
        recipientDeviceId,
        conversationId,
        envelope: Buffer.alloc(8).toString("base64"),
        expiry: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().status).toBe("queued");
  });

  it.skipIf(!databaseUrl)("polls queued envelopes for the recipient", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/mailbox?limit=10",
      headers: { authorization: `Bearer ${recipientToken}` },
    });
    expect(response.statusCode).toBe(200);
    expect(Array.isArray(response.json().messages)).toBe(true);
  });

  it.skipIf(!databaseUrl)("acknowledges a mailbox message idempotently", async () => {
    const submitted = await app.inject({
      method: "POST",
      url: "/mailbox",
      headers: { authorization: `Bearer ${actorToken}` },
      payload: {
        recipientDeviceId,
        envelope: Buffer.alloc(8, 2).toString("base64"),
        expiry: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    const messageId = submitted.json().messageId;
    const first = await app.inject({
      method: "POST",
      url: `/mailbox/${messageId}/ack`,
      headers: { authorization: `Bearer ${recipientToken}` },
      payload: { state: "read" },
    });
    const second = await app.inject({
      method: "POST",
      url: `/mailbox/${messageId}/ack`,
      headers: { authorization: `Bearer ${recipientToken}` },
      payload: { state: "read" },
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
  });

  it.skipIf(!databaseUrl)("acks concurrently without duplicating the delivery receipt", async () => {
    const submitted = await app.inject({
      method: "POST",
      url: "/mailbox",
      headers: { authorization: `Bearer ${actorToken}` },
      payload: {
        recipientDeviceId,
        envelope: Buffer.alloc(8, 4).toString("base64"),
        expiry: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    expect(submitted.statusCode).toBe(201);
    const messageId = submitted.json<{ messageId: string }>().messageId;
    const ack = () =>
      app.inject({
        method: "POST",
        url: `/mailbox/${messageId}/ack`,
        headers: { authorization: `Bearer ${recipientToken}` },
        payload: { state: "read" },
      });
    const [first, second] = await Promise.all([ack(), ack()]);
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    const firstReceipt = first.json<{ receipt: { id: string } }>().receipt;
    const secondReceipt = second.json<{ receipt: { id: string } }>().receipt;
    expect(secondReceipt.id).toBe(firstReceipt.id);
    if (client) {
      const { rows } = await client.query(`SELECT id FROM delivery_receipts WHERE message_id = $1`, [messageId]);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(firstReceipt.id);
    }
  });

  it.skipIf(!databaseUrl)("sweeps expired queued messages without touching live ones", async () => {
    if (!client) return;
    const expiredId = randomUUID();
    const liveId = randomUUID();
    const ackedExpiredId = randomUUID();
    await client.query(
      `INSERT INTO mailbox_messages
         (id, recipient_device_id, conversation_id, sender_device_id, envelope, enqueued_at, expires_at, status, acked_at)
       VALUES
         ($1, $4, NULL, $5, decode('01', 'hex'), now() - interval '2 hours', now() - interval '1 hour', 'queued', NULL),
         ($2, $4, NULL, $5, decode('01', 'hex'), now(), now() + interval '1 hour', 'queued', NULL),
         ($3, $4, NULL, $5, decode('01', 'hex'), now() - interval '2 hours', now() - interval '1 hour', 'acked', now())`,
      [expiredId, liveId, ackedExpiredId, recipientDeviceId, actorDeviceId],
    );
    const { rows: dueRows } = await client.query(
      `SELECT count(*)::int AS n FROM mailbox_messages WHERE status = 'queued' AND expires_at <= now()`,
    );
    const dueCount = dueRows[0]?.n as number;
    const { MailboxService } = await import("../../src/mailbox/mailbox.service.ts");
    const sweeps = app.get(MailboxService);
    // Two concurrent sweeps must transition each due row exactly once
    // between them: the guarded update re-checks status = 'queued', so
    // deleting that guard would make the sum exceed the due count.
    const [first, second] = await Promise.all([
      sweeps.sweepExpiredMessages(),
      sweeps.sweepExpiredMessages(),
    ]);
    expect(first + second).toBe(dueCount);
    const { rows } = await client.query(`SELECT id, status FROM mailbox_messages WHERE id = ANY($1)`, [
      [expiredId, liveId, ackedExpiredId],
    ]);
    const byId = new Map(rows.map((row: { id: string; status: string }) => [row.id, row.status]));
    expect(byId.get(expiredId)).toBe("expired");
    expect(byId.get(liveId)).toBe("queued");
    expect(byId.get(ackedExpiredId)).toBe("acked");
  });

  it.skipIf(!databaseUrl)("upgrades a delivered receipt to read without downgrading", async () => {
    const submitted = await app.inject({
      method: "POST",
      url: "/mailbox",
      headers: { authorization: `Bearer ${actorToken}` },
      payload: {
        recipientDeviceId,
        envelope: Buffer.alloc(8, 3).toString("base64"),
        expiry: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    expect(submitted.statusCode).toBe(201);
    const messageId = submitted.json<{ messageId: string }>().messageId;
    const ack = (state: string) =>
      app.inject({
        method: "POST",
        url: `/mailbox/${messageId}/ack`,
        headers: { authorization: `Bearer ${recipientToken}` },
        payload: { state },
      });

    const delivered = await ack("delivered");
    const read = await ack("read");
    const noDowngrade = await ack("delivered");

    expect(delivered.statusCode).toBe(200);
    expect(read.statusCode).toBe(200);
    expect(noDowngrade.statusCode).toBe(200);
    const deliveredReceipt = delivered.json<{ receipt: { id: string; state: string; receiptAt: string } }>().receipt;
    const readReceipt = read.json<{ receipt: { id: string; state: string; receiptAt: string } }>().receipt;
    expect(deliveredReceipt.state).toBe("delivered");
    expect(readReceipt).toMatchObject({ id: deliveredReceipt.id, state: "read" });
    expect(Date.parse(readReceipt.receiptAt)).toBeGreaterThanOrEqual(Date.parse(deliveredReceipt.receiptAt));
    expect(noDowngrade.json<{ receipt: { state: string } }>().receipt.state).toBe("read");

    if (client) {
      const { rows } = await client.query(`SELECT state FROM delivery_receipts WHERE message_id = $1`, [messageId]);
      expect(rows[0]?.state).toBe("read");
    }
  });

  it.skipIf(!databaseUrl)("lists delivery receipts for the sender", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/delivery/receipts",
      headers: { authorization: `Bearer ${actorToken}` },
    });
    expect(response.statusCode).toBe(200);
    expect(Array.isArray(response.json().receipts)).toBe(true);
  });

  it.skipIf(!databaseUrl)("uses the queued recipient index for mailbox poll", async () => {
    if (!client) return;
    const senderDeviceId = actorDeviceId;
    const rid = recipientDeviceId;
    await client.query(
      `INSERT INTO mailbox_messages
         (id, recipient_device_id, sender_device_id, envelope, enqueued_at, expires_at, status)
       SELECT gen_random_uuid(), $1, $2, decode('01','hex'),
              now() + (n * interval '1 millisecond'), now() + interval '1 hour', 'queued'
       FROM generate_series(1, 20) AS n`,
      [rid, senderDeviceId],
    );
    await client.query("SET enable_seqscan = off");
    const plan = await client.query<{ "QUERY PLAN": unknown }>(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
       SELECT id FROM mailbox_messages
       WHERE recipient_device_id = $1 AND status = 'queued'
       ORDER BY enqueued_at
       LIMIT 10`,
      [rid],
    );
    const text = JSON.stringify(plan.rows[0]?.["QUERY PLAN"] ?? null);
    // Migration 0002 superseded the old queued index with the poll index
    // (recipient, enqueued_at, id, expires_at); selecting only id makes
    // it an index-only scan.
    expect(text).toMatch(/Index (Only )?Scan/);
    expect(text).toContain("mailbox_messages_poll_idx");
  });

  it.skipIf(!databaseUrl)("returns 413 when the recipient's queued quota is exhausted", async () => {
    if (!client) return;
    const { MAILBOX_MAX_QUEUED_MESSAGES } = await import("../../src/mailbox/mailbox.service.ts");
    await client.query(
      `INSERT INTO mailbox_messages
         (id, recipient_device_id, sender_device_id, envelope, enqueued_at, expires_at, status)
       SELECT gen_random_uuid(), $1, $2, decode('01','hex'), now(), now() + interval '1 hour', 'queued'
       FROM generate_series(1, $3::integer)`,
      [quotaDeviceId, actorDeviceId, MAILBOX_MAX_QUEUED_MESSAGES],
    );
    try {
      const response = await app.inject({
        method: "POST",
        url: "/mailbox",
        headers: { authorization: `Bearer ${actorToken}` },
        payload: {
          recipientDeviceId: quotaDeviceId,
          envelope: Buffer.alloc(8, 9).toString("base64"),
          expiry: new Date(Date.now() + 60_000).toISOString(),
        },
      });
      expect(response.statusCode).toBe(413);
      expect(response.json()).toMatchObject({ error: "Payload Too Large" });
    } finally {
      await client.query(`DELETE FROM mailbox_messages WHERE recipient_device_id = $1`, [quotaDeviceId]);
    }
  });

  it.skipIf(!databaseUrl)("does not count expired queued messages against the recipient quota", async () => {
    if (!client) return;
    const { MAILBOX_MAX_QUEUED_MESSAGES } = await import("../../src/mailbox/mailbox.service.ts");
    await client.query(
      `INSERT INTO mailbox_messages
         (id, recipient_device_id, sender_device_id, envelope, enqueued_at, expires_at, status)
       SELECT gen_random_uuid(), $1, $2, decode('01','hex'), now(), now() - interval '1 hour', 'queued'
       FROM generate_series(1, $3::integer)`,
      [quotaDeviceId, actorDeviceId, MAILBOX_MAX_QUEUED_MESSAGES],
    );
    try {
      const response = await app.inject({
        method: "POST",
        url: "/mailbox",
        headers: { authorization: `Bearer ${actorToken}` },
        payload: {
          recipientDeviceId: quotaDeviceId,
          envelope: Buffer.alloc(8, 8).toString("base64"),
          expiry: new Date(Date.now() + 60_000).toISOString(),
        },
      });
      expect(response.statusCode).toBe(201);
    } finally {
      await client.query(`DELETE FROM mailbox_messages WHERE recipient_device_id = $1`, [quotaDeviceId]);
    }
  });

  it.skipIf(!databaseUrl)("never returns an expired queued message from poll", async () => {
    if (!client) return;
    const expiredId = randomUUID();
    await client.query(
      `INSERT INTO mailbox_messages
         (id, recipient_device_id, sender_device_id, envelope, enqueued_at, expires_at, status)
       VALUES ($1, $2, $3, decode('01','hex'), now(), now() - interval '1 hour', 'queued')`,
      [expiredId, quotaDeviceId, actorDeviceId],
    );
    try {
      const response = await app.inject({
        method: "GET",
        url: "/mailbox?limit=100",
        headers: { authorization: `Bearer ${quotaToken}` },
      });
      expect(response.statusCode).toBe(200);
      const ids = response.json<{ messages: { id: string }[] }>().messages.map((message) => message.id);
      expect(ids).not.toContain(expiredId);
    } finally {
      await client.query(`DELETE FROM mailbox_messages WHERE id = $1`, [expiredId]);
    }
  });

  it.skipIf(!databaseUrl)("pages the mailbox with a cursor without loss or duplication", async () => {
    if (!client) return;
    const pagerDeviceId = randomUUID();
    const pagerToken = randomBytes(32).toString("base64url");
    await client.query(`INSERT INTO devices (id, user_id, created_at, last_seen_at, revoked_at) VALUES ($1, $2, now(), now(), NULL)`, [
      pagerDeviceId,
      userId,
    ]);
    await insertSession(client, pagerDeviceId, pagerToken);
    const submitted: string[] = [];
    try {
      for (let index = 0; index < 3; index += 1) {
        const created = await app.inject({
          method: "POST",
          url: "/mailbox",
          headers: { authorization: `Bearer ${actorToken}` },
          payload: {
            recipientDeviceId: pagerDeviceId,
            envelope: Buffer.alloc(8, index + 1).toString("base64"),
            expiry: new Date(Date.now() + 60_000).toISOString(),
          },
        });
        expect(created.statusCode).toBe(201);
        submitted.push(created.json<{ messageId: string }>().messageId);
      }
      const head = await app.inject({
        method: "GET",
        url: "/mailbox?limit=2",
        headers: { authorization: `Bearer ${pagerToken}` },
      });
      expect(head.statusCode).toBe(200);
      const headBody = head.json<{ messages: { id: string }[]; nextCursor: string | null }>();
      expect(headBody.messages).toHaveLength(2);
      const { nextCursor } = headBody;
      expect(typeof nextCursor).toBe("string");
      if (typeof nextCursor !== "string") throw new Error("expected a next cursor");
      const headIds = headBody.messages.map((message) => message.id);

      const tail = await app.inject({
        method: "GET",
        url: `/mailbox?limit=2&cursor=${encodeURIComponent(nextCursor)}`,
        headers: { authorization: `Bearer ${pagerToken}` },
      });
      expect(tail.statusCode).toBe(200);
      const tailBody = tail.json<{ messages: { id: string }[]; nextCursor: string | null }>();
      const tailIds = tailBody.messages.map((message) => message.id);
      expect(tailIds).toHaveLength(1);
      expect(new Set([...headIds, ...tailIds]).size).toBe(3);
      expect(tailBody.messages.every((message) => !headIds.includes(message.id))).toBe(true);
      expect(tailBody.nextCursor).toBeNull();

      const invalid = await app.inject({
        method: "GET",
        url: "/mailbox?limit=2&cursor=not-a-cursor",
        headers: { authorization: `Bearer ${pagerToken}` },
      });
      expect(invalid.statusCode).toBe(400);
    } finally {
      await client.query(`DELETE FROM mailbox_messages WHERE recipient_device_id = $1`, [pagerDeviceId]);
      await client.query(`DELETE FROM sessions WHERE device_id = $1`, [pagerDeviceId]);
      await client.query(`DELETE FROM devices WHERE id = $1`, [pagerDeviceId]);
    }
  });
});
