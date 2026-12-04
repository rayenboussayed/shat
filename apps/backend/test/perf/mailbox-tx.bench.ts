import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Pool } from "pg";

/** DATABASE_URL gates this bench: without a database the suite stays green. */
const databaseUrl = process.env.DATABASE_URL;

/**
 * Mailbox transaction bench: measures the advisory-locked read transaction
 * behind mailbox polling (advisory lock plus a queued-count select).
 * Measurement-only: timings depend on the backing database, so no committed
 * baseline is compared; the assertion only proves the transaction stays
 * functionally correct. Runs in its own scratch schema, created and dropped
 * around the bench, so it never touches application data.
 */
describe.skipIf(!databaseUrl)("mailbox transaction", () => {
  let pool: Pool | undefined;
  let schemaName = "";
  let lastQueued = -1;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("DATABASE_URL is required for the mailbox transaction bench");
    pool = new Pool({ connectionString: databaseUrl });
    const admin = await pool.connect();
    try {
      schemaName = `bench_tx_${randomUUID().replaceAll("-", "")}`;
      await admin.query(`CREATE SCHEMA "${schemaName}"`);
      await admin.query(`SET search_path TO "${schemaName}", public`);
      const migration = await readFile(new URL("../../drizzle/0001_initial_shat.sql", import.meta.url), "utf8");
      await admin.query(migration);
    } finally {
      admin.release();
    }
  }, 30_000);

  afterAll(async () => {
    if (pool) {
      const admin = await pool.connect();
      try {
        if (schemaName) await admin.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      } finally {
        admin.release();
        await pool.end();
        pool = undefined;
      }
    }
  });

  test("advisory-locked mailbox poll transaction", { retry: 3 }, async ({ bench }) => {
    const active = pool;
    if (!active || !schemaName) {
      throw new Error("bench schema is not ready");
    }
    await bench("advisory-locked mailbox poll transaction", async () => {
      const client = await active.connect();
      try {
        await client.query(`SET search_path TO "${schemaName}", public`);
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))", [
          "bench-mailbox-tx",
        ]);
        const result = await client.query("SELECT count(*)::int AS queued FROM mailbox_messages WHERE status = $1", [
          "queued",
        ]);
        await client.query("COMMIT");
        lastQueued = result.rows[0].queued as number;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    }).run();
    expect(lastQueued).toBeGreaterThanOrEqual(0);
  });
});
