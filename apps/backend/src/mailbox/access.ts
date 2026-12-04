import { and, eq, isNull } from "drizzle-orm";
import type { DatabaseService } from "../db/db.ts";
import { conversationMembers, conversations } from "../db/db.ts";

/** Drizzle database handle shared by mailbox helpers. */
export type MailboxDatabase = DatabaseService["db"];

/**
 * Outcome of the conversation membership gate for a mailbox submission.
 *
 * - `"ok"`: the conversation exists and both devices are active members.
 * - `"conversation-missing"`: no conversation row for the given id.
 * - `"sender-not-member"`: the submitting actor is not an active member.
 * - `"recipient-not-member"`: the recipient device is not an active member.
 */
export type ConversationAccess =
  | "ok"
  | "conversation-missing"
  | "sender-not-member"
  | "recipient-not-member";

/**
 * Verifies that a conversation exists and that both the submitting actor and
 * the recipient device are active (not left) members of it.
 *
 * Runs the same three sequential membership selects the mailbox submission
 * path always needed; the caller maps the outcome to its public error shape.
 * These are read-only gates and run outside the submission transaction,
 * exactly as before; the advisory lock still guards the quota gate inside it.
 *
 * @param db - Drizzle database handle to read conversations from.
 * @param conversationId - Conversation the envelope is submitted under.
 * @param actorId - Device id of the submitting actor.
 * @param recipientDeviceId - Device id of the intended recipient.
 * @returns The access outcome; `"ok"` when submission may proceed.
 */
export async function checkConversationAccess(
  db: MailboxDatabase,
  conversationId: string,
  actorId: string,
  recipientDeviceId: string,
): Promise<ConversationAccess> {
  const [conversation] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  if (!conversation) {
    return "conversation-missing";
  }
  const [membership] = await db
    .select({ id: conversationMembers.conversationId })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.memberDeviceId, actorId),
        isNull(conversationMembers.leftAt),
      ),
    )
    .limit(1);
  if (!membership) {
    return "sender-not-member";
  }
  const [recipientMembership] = await db
    .select({ id: conversationMembers.conversationId })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.memberDeviceId, recipientDeviceId),
        isNull(conversationMembers.leftAt),
      ),
    )
    .limit(1);
  if (!recipientMembership) {
    return "recipient-not-member";
  }
  return "ok";
}
