import { describe, expect, it } from "vitest";
import * as schema from "../../src/schema.js";

const expectedTables = [
  "attachments",
  "auditEvents",
  "conversationMembers",
  "conversations",
  "deliveryReceipts",
  "deviceIdentityKeys",
  "devices",
  "mailboxMessages",
  "oneTimePrekeys",
  "pushEndpoints",
  "serviceMetrics",
  "sessions",
  "signedPrekeys",
  "users",
] as const;

describe("database schema tables", () => {
  it("exports exactly the fourteen domain tables", () => {
    expect(Object.keys(schema).sort()).toEqual([...expectedTables].sort());
  });

  it("exposes each table as a defined object", () => {
    for (const name of expectedTables) {
      expect(typeof schema[name]).toBe("object");
    }
  });
});
