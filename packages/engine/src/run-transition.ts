import { schema } from '@agents-yard/db';
import { sql } from 'drizzle-orm';

/** A monotonic server timestamp for persisted run state transitions. */
export function nextRunHeartbeat(clock: () => Date) {
  return sql<Date>`greatest(
    coalesce(${schema.agentRuns.heartbeatAt}, ${schema.agentRuns.createdAt}) + interval '1 millisecond',
    ${clock()}
  )`;
}
