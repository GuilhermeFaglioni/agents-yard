/**
 * WhatsApp · fatia 2 (docs/specs/whatsapp/02-envio-e-agente.md, R5 e R8). Ciclo do servidor: roda
 * a fila de envio e fecha as janelas de agrupamento das conversas de agente.
 */
import type { Db } from '@agents-yard/db';
import {
  type EngineDeps,
  processWhatsappAgentReplies,
  processWhatsappOutbox,
  type WhatsappProvider,
  type WhatsappSendLimits,
} from '@agents-yard/engine';
import type { EventReference } from '../realtime/events';

export type WhatsappWorkerDeps = {
  db: Db;
  provider: WhatsappProvider;
  limits?: WhatsappSendLimits;
  queue: EngineDeps['queue'];
  events: Parameters<typeof processWhatsappAgentReplies>[0]['events'];
  publish(event: EventReference): Promise<void>;
  now?: () => Date;
};

/** Uma volta do ciclo. Exportada para os testes e para o `kick` das rotas. */
export async function runWhatsappTick(deps: WhatsappWorkerDeps) {
  const now = deps.now?.() ?? new Date();
  const tasks = await processWhatsappAgentReplies({
    db: deps.db,
    queue: deps.queue,
    events: deps.events,
    now,
  });
  const touched = await processWhatsappOutbox({
    db: deps.db,
    provider: deps.provider,
    ...(deps.limits ? { limits: deps.limits } : {}),
    now,
  });
  for (const { orgId, conversationIds } of touched)
    for (const conversationId of conversationIds.slice(0, 20))
      await deps
        .publish({ type: 'whatsapp.updated', orgId, conversationId })
        .catch((error) =>
          console.error('whatsapp realtime publish failed', error),
        );
  return { tasks, touched };
}

export function startWhatsappWorker(
  deps: WhatsappWorkerDeps & { intervalMs?: number },
) {
  let running: Promise<unknown> | undefined;
  let again = false;
  const tick = () => {
    if (running) {
      again = true;
      return;
    }
    running = runWhatsappTick(deps)
      .catch((error) => console.error('whatsapp worker failed', error))
      .finally(() => {
        running = undefined;
        if (again) {
          again = false;
          tick();
        }
      });
  };
  const timer = setInterval(tick, deps.intervalMs ?? 3_000);
  return {
    kick: tick,
    async stop() {
      clearInterval(timer);
      await running;
    },
  };
}
