import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { EngineError, type MessageDTO, type RunDTO } from './types';

export async function loadMessage(db: Db, id: string): Promise<MessageDTO> {
  const [row] = await db.select({ message: schema.messages, memberName: schema.user.name })
    .from(schema.messages)
    .leftJoin(schema.members, eq(schema.messages.authorMemberId, schema.members.id))
    .leftJoin(schema.user, eq(schema.members.userId, schema.user.id))
    .where(eq(schema.messages.id, id));
  if (!row) throw new EngineError('NotFound', 'Message not found');
  if (!row.message.authorMemberId) throw new EngineError('NotFound', 'Member author not found');
  const author: MessageDTO['author'] = { kind: 'member', id: row.message.authorMemberId, name: row.memberName ?? '' };
  return { id: row.message.id, channelId: row.message.channelId, body: row.message.body, hop: row.message.hop,
    createdAt: row.message.createdAt.toISOString(), clientId: row.message.clientId, author, runId: row.message.runId };
}

export async function loadRun(db: Db, id: string): Promise<RunDTO> {
  const [r] = await db.select().from(schema.agentRuns).where(eq(schema.agentRuns.id, id));
  if (!r) throw new EngineError('NotFound', 'Run not found');
  return { id: r.id, agentId: r.agentId, channelId: r.channelId, triggerMessageId: r.triggerMessageId,
    status: r.status as RunDTO['status'], errorCode: r.errorCode };
}
