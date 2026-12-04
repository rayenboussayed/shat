import { drizzle } from "drizzle-orm/node-postgres";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { checkConversationAccess } from "../../src/mailbox/access.ts";
import { checkMailboxQuota } from "../../src/mailbox/quota.ts";
import { toMailboxMessageView } from "../../src/mailbox/view.ts";
import { mailboxMessages } from "../../src/db/db.ts";
import type { DatabaseService } from "../../src/db/db.ts";
import * as schema from "../../../../packages/database/src/schema.ts";

const databaseUrl = process.env.DATABASE_URL;
const actorDeviceId = randomUUID();
const recipientDeviceId = randomUUID();
const outsiderDeviceId = randomUUID();
const freshDeviceId = randomUUID();
const userId = randomUUID();
const conversationId = randomUUID();

describe.skipIf(!databaseUrl)("mailbox helpers", () => {
  let pool: Pool | undefined;
  let db: DatabaseService["db"];
  let schemaName = "";

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("DATABASE_URL is required for mailbox helper tests");
    pool = new Pool({ connectionString: databaseUrl });
    const admin = await pool.connect();
    try {
      schemaName = `shat_p6_${randomUUID().replaceAll("-", "")}`;
      await admin.query(`CREATE SCHEMA "${schemaName}"`);
      await admin.query(`SET search_path TO "${schemaName}", public`);
      const migration = await readFile(new URL("../../drizzle/0001_initial_shat.sql", import.meta.url), "utf8");
      await admin.query(migration);
      await admin.query(`INSERT INTO users (id, created_at, status) VALUES ($1, now(), 'active')`, [userId]);
      await admin.query(
        `INSERT INTO devices (id, user_id, created_at, last_seen_at, revoked_at)
         VALUES ($1, $4, now(), now(), NULL), ($2, $4, now(), now(), NULL), ($3, $4, now(), now(), NULL), ($5, $4, now(), now(), NULL)`,
        [actorDeviceId, recipientDeviceId, outsiderDeviceId, userId, freshDeviceId],
      );
      await admin.query(`INSERT INTO conversations (id, kind, created_at) VALUES ($1, 'direct', now())`, [
        conversationId,
      ]);
      await admin.query(
        `INSERT INTO conversation_members (conversation_id, member_device_id, role, joined_at, left_at)
         VALUES ($1, $2, 'member', now(), NULL)`,
        [conversationId, actorDeviceId],
      );
      await admin.query(
        `INSERT INTO mailbox_messages
           (id, recipient_device_id, conversation_id, sender_device_id, envelope, enqueued_at, expires_at, status, attempt_count)
         VALUES ($1, $2, NULL, $3, decode('aGVsbG8=', 'base64'), now(), now() + interval '1 day', 'queued', 0)`,
        [randomUUID(), recipientDeviceId, actorDeviceId],
      );
    } finally {
      admin.release();
    }
    const runtimeUrl = new URL(databaseUrl);
    runtimeUrl.searchParams.set("options", `-c search_path=${schemaName},public`);
    db = drizzle(new Pool({ connectionString: runtimeUrl.toString() }), { schema });
  }, 30_000);

  afterAll(async () => {
    if (!pool) return;
    const admin = await pool.connect();
    try {
      await admin.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    } finally {
      admin.release();
      await pool.end();
    }
  });

  it("reports a missing conversation", async () => {
    await expect(checkConversationAccess(db, randomUUID(), actorDeviceId, recipientDeviceId)).resolves.toBe(
      "conversation-missing",
    );
  });

  it("reports a recipient outside the conversation", async () => {
    await expect(checkConversationAccess(db, conversationId, actorDeviceId, outsiderDeviceId)).resolves.toBe(
      "recipient-not-member",
    );
  });

  it("passes the quota gate for a device with no queued mail", async () => {
    await expect(
      db.transaction((tx) => checkMailboxQuota(tx, freshDeviceId, 10, new Date())),
    ).resolves.toBe(false);
  });

  it("presents wire-format rows through the shared view", async () => {
    const rows = await db.select().from(mailboxMessages).limit(1);
    const wireRow = JSON.parse(JSON.stringify(rows[0])) as typeof rows[number];
    const view = toMailboxMessageView(wireRow);
    expect(view.envelope).toBe("aGVsbG8=");
    expect(view.status).toBe("queued");
    expect(Date.parse(view.enqueuedAt)).not.toBeNaN();
  });
});
