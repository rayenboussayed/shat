import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createApiClient,
  GHOST_MODE_DEFAULT,
  isConversationListResponse,
  isGhostModeEnabled,
  isMailboxPollResponse,
} from "../../src/index.js";

describe("api-types package surface", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exposes the client factory as a function", () => {
    expect(typeof createApiClient).toBe("function");
  });

  it("sends requests to the base URL the client was created with", async () => {
    const fetchMock = vi.fn(async (request: Request) => Response.json({ url: request.url }));
    vi.stubGlobal("fetch", fetchMock);

    const { data } = await createApiClient("https://api.example.test").GET("/health");

    expect(data).toEqual({ url: "https://api.example.test/health" });
  });

  it("exposes the runtime guards as functions", () => {
    expect(typeof isConversationListResponse).toBe("function");
    expect(typeof isMailboxPollResponse).toBe("function");
  });

  it("accepts a minimal valid conversation list", () => {
    expect(isConversationListResponse({ conversations: [] })).toBe(true);
  });

  it("rejects malformed conversation list payloads", () => {
    expect(isConversationListResponse(null)).toBe(false);
    expect(isConversationListResponse({ conversations: "nope" })).toBe(false);
    expect(isConversationListResponse({ conversations: [{ id: 1 }] })).toBe(false);
  });

  it("accepts a minimal valid mailbox poll payload", () => {
    expect(isMailboxPollResponse({ messages: [] })).toBe(true);
    expect(
      isMailboxPollResponse({
        messages: [
          {
            id: "m1",
            recipientDeviceId: "d1",
            conversationId: null,
            senderDeviceId: "d2",
            envelope: "Zg==",
            enqueuedAt: "2026-01-01T00:00:00.000Z",
            expiresAt: "2026-01-02T00:00:00.000Z",
            status: "queued",
          },
        ],
      }),
    ).toBe(true);
  });

  it("rejects malformed mailbox poll payloads", () => {
    expect(isMailboxPollResponse(null)).toBe(false);
    expect(isMailboxPollResponse({ messages: "nope" })).toBe(false);
    expect(isMailboxPollResponse({ messages: [{ id: "m1" }] })).toBe(false);
    expect(isMailboxPollResponse({ messages: [{ id: "m1", status: "queued" }] })).toBe(false);
  });

  it("exposes demo constants with their defaults", () => {
    expect(typeof GHOST_MODE_DEFAULT).toBe("boolean");
    expect(isGhostModeEnabled(undefined)).toBe(GHOST_MODE_DEFAULT);
    expect(isGhostModeEnabled(false)).toBe(false);
  });
});
