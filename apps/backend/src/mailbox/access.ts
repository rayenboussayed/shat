import { and, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { DatabaseService } from "../db/db.ts";
import { conversationMembers, conversations } from "../db/db.ts";

/** Drizzle database handle shared by mailbox helpers. */
export type MailboxDatabase = DatabaseService["db"];

const actorMembership = alias(conversationMembers, "actor_membership");
const recipientMembership = alias(conversationMembers, "recipient_membership");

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
 * One statement left-joins the conversation to the actor's and the recipient's
 * active membership rows. Both joins hit the `(conversation_id, member_device_id)`
 * primary key, so the gate costs one round trip instead of three. The caller
 * maps the outcome to its public error shape. The gate is read-only and runs
 * outside the submission transaction; the advisory lock still guards the quota
 * gate inside it.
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
  const [row] = await db
    .select({
      id: conversations.id,
      actorMembership: actorMembership.conversationId,
      recipientMembership: recipientMembership.conversationId,
    })
    .from(conversations)
    .leftJoin(
      actorMembership,
      and(
        eq(actorMembership.conversationId, conversations.id),
        eq(actorMembership.memberDeviceId, actorId),
        isNull(actorMembership.leftAt),
      ),
    )
    .leftJoin(
      recipientMembership,
      and(
        eq(recipientMembership.conversationId, conversations.id),
        eq(recipientMembership.memberDeviceId, recipientDeviceId),
        isNull(recipientMembership.leftAt),
      ),
    )
    .where(eq(conversations.id, conversationId))
    .limit(1);
  if (!row) {
    return "conversation-missing";
  }
  if (!row.actorMembership) {
    return "sender-not-member";
  }
  if (!row.recipientMembership) {
    return "recipient-not-member";
  }
  return "ok";
}
