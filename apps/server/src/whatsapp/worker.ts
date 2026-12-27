/**
 * WhatsApp · fatia 2 (docs/specs/whatsapp/02-envio-e-agente.md, R5 e R8). Ciclo do servidor: roda
 * a fila de envio e fecha as janelas de agrupamento das conversas de agente.
 */
import type { Db } from '@agents-yard/db';
import {
  type EngineDeps,
  processWhatsappAgentReplies,
  processWhatsappInboxDeadlines,
  processWhatsappMedia,
  processWhatsappOutbox,
  type WhatsappMediaStore,
  type WhatsappProvider,
  type WhatsappSendLimits,
  type WhatsappTranscriber,
} from '@agents-yard/engine';
import type { EventReference } from '../realtime/events';

export type WhatsappWorkerDeps = {
  db: Db;
  provider: WhatsappProvider;
  limits?: WhatsappSendLimits;
  /** GUI-56: disco dos arquivos e transcritor local (opcional). */
  media?: WhatsappMediaStore;
  transcriber?: WhatsappTranscriber | null;
  queue: EngineDeps['queue'];
  events: Parameters<typeof processWhatsappAgentReplies>[0]['events'];
  cancelTask?: Parameters<typeof processWhatsappAgentReplies>[0]['cancelTask'];
  publish(event: EventReference): Promise<void>;
  now?: () => Date;
};

/** Uma volta do ciclo. Exportada para os testes e para o `kick` das rotas. */
export async function runWhatsappTick(deps: WhatsappWorkerDeps) {
  const now = deps.now?.() ?? new Date();
  // GUI-56 (R2, R3): baixa e transcreve antes, para o agente já ler o texto do áudio.
  const media = deps.media
    ? await processWhatsappMedia({
        db: deps.db,
        provider: deps.provider,
        store: deps.media,
        transcriber: deps.transcriber ?? null,
      })
    : { touched: [], attention: [] };
  const tasks = await processWhatsappAgentReplies({
    db: deps.db,
    queue: deps.queue,
    events: deps.events,
    ...(deps.cancelTask ? { cancelTask: deps.cancelTask } : {}),
    now,
  });
  const touched = await processWhatsappOutbox({
    db: deps.db,
    provider: deps.provider,
    ...(deps.limits ? { limits: deps.limits } : {}),
    ...(deps.media ? { media: deps.media } : {}),
    now,
  });
  // GUI-62 (R4): prazos vencidos da caixa de atendimento.
  const overdue = await processWhatsappInboxDeadlines({ db: deps.db, now });
  for (const item of overdue)
    await deps
      .publish({ type: 'whatsapp.inbox_overdue', ...item })
      .catch((error) =>
        console.error('whatsapp inbox alert publish failed', error),
      );
  for (const item of media.attention.slice(0, 20))
    await deps
      .publish({ type: 'whatsapp.attention', ...item })
      .catch((error) =>
        console.error('whatsapp attention publish failed', error),
      );
  for (const { orgId, conversationIds } of [...media.touched, ...touched])
    for (const conversationId of conversationIds.slice(0, 20))
      await deps
        .publish({ type: 'whatsapp.updated', orgId, conversationId })
        .catch((error) =>
          console.error('whatsapp realtime publish failed', error),
        );
  return { tasks, touched, media, overdue };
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
