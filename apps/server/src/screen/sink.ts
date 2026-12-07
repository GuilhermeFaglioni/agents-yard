import { type Db, schema } from '@agents-yard/db';
import type { ScreenEvent, ScreenService } from '@agents-yard/engine';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { ScreenFrameSink } from '../machines/hub';
import type { ScreenRelay } from './relay';

/** Destino dos frames de tela v11 vindos do runner (passo 10 · fatia 03). */
export function createScreenSink(deps: {
  db: Db;
  service: ScreenService;
  relay: Pick<
    ScreenRelay,
    'registerSession' | 'onFrame' | 'onTabs' | 'onNavResult' | 'sessionEnded'
  >;
  gateway: {
    denyScreenApprovals(
      orgId: string,
      runId: string,
      reason: string,
    ): Promise<unknown>;
  };
  publish(event: {
    type: 'screen.event';
    orgId: string;
    event: ScreenEvent;
  }): Promise<void> | void;
}): ScreenFrameSink {
  const { db, service, relay, gateway } = deps;
  const runOf = async (orgId: string, runId: string) => {
    const [run] = await db
      .select({ agentId: schema.agentRuns.agentId })
      .from(schema.agentRuns)
      .where(
        and(eq(schema.agentRuns.id, runId), eq(schema.agentRuns.orgId, orgId)),
      );
    return run ?? null;
  };
  return {
    async started(ctx, frame) {
      const run = await runOf(ctx.orgId, frame.runId);
      if (!run || run.agentId !== frame.agentId) return;
      const session = await service.ensureBrowserSession({
        orgId: ctx.orgId,
        runId: frame.runId,
        agentId: frame.agentId,
        machineId: ctx.machineId,
      });
      // `ensureBrowserSession` reaproveita a sessão ativa do agente, mesmo de outra execução:
      // só registra quando o banco diz que ela pertence a esta execução.
      if (session.runId !== frame.runId) return;
      relay.registerSession(ctx.orgId, frame.runId, 'browser', {
        sessionId: session.sessionId,
        machineId: ctx.machineId,
      });
    },
    async ended(ctx, frame) {
      const [row] = await db
        .select({ id: schema.screenSessions.id })
        .from(schema.screenSessions)
        .where(
          and(
            eq(schema.screenSessions.orgId, ctx.orgId),
            eq(schema.screenSessions.runId, frame.runId),
            eq(schema.screenSessions.kind, frame.sessionKind),
            eq(schema.screenSessions.machineId, ctx.machineId),
            isNull(schema.screenSessions.endedAt),
          ),
        );
      if (!row) return;
      await service.endSession({
        orgId: ctx.orgId,
        sessionId: row.id,
        reason: frame.reason as never,
      });
    },
    frame: (ctx, frame) => relay.onFrame(ctx, frame as never),
    tabs: (ctx, frame) => relay.onTabs(ctx, frame as never),
    navResult: (ctx, frame) => relay.onNavResult(ctx, frame as never),
    controlAck: () => {},
    async permissions(ctx, frame) {
      await deps.publish({
        type: 'screen.event',
        orgId: ctx.orgId,
        event: {
          type: 'screen.permissions.changed',
          orgId: ctx.orgId,
          machineId: ctx.machineId,
        },
      });
      if (
        frame.accessibility === 'granted' &&
        frame.screenRecording === 'granted'
      )
        return;
      const pending = await db
        .select({ runId: schema.approvals.runId })
        .from(schema.approvals)
        .innerJoin(
          schema.agents,
          eq(schema.agents.id, schema.approvals.agentId),
        )
        .where(
          and(
            eq(schema.approvals.orgId, ctx.orgId),
            eq(schema.agents.machineId, ctx.machineId),
            eq(schema.approvals.status, 'pending'),
            inArray(schema.approvals.toolName, [
              'desktop_session',
              'desktop_dangerous',
            ]),
          ),
        );
      for (const runId of new Set(pending.map((p) => p.runId)))
        await gateway.denyScreenApprovals(
          ctx.orgId,
          runId,
          'permissions_revoked',
        );
    },
    async evidenceUpload(ctx, frame) {
      const run = await runOf(ctx.orgId, frame.runId);
      if (!run) return { ok: false, code: 'not_found' };
      return service.storeEvidence({
        orgId: ctx.orgId,
        runId: frame.runId,
        agentId: run.agentId,
        kind: frame.kind,
        seq: frame.seq,
        mime: frame.mime,
        data: frame.data,
        machineId: ctx.machineId,
      });
    },
  };
}
