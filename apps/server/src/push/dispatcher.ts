/**
 * Despachante de notificações push (spec passo-12/16, R9). Escuta o barramento de eventos e, para pedido de
 * aprovação, impedimento (pergunta pendente ou tarefa travada) e entrega concluída, manda um push a quem
 * pode ver/decidir o item, conforme as escolhas de cada dispositivo. Um envio por item (`push_dispatches`).
 */
import { type Db, schema } from '@agents-yard/db';
import { and, eq, inArray, lt } from 'drizzle-orm';
import type { EventReference } from '../realtime/events';
import {
  clip,
  type PushKind,
  type PushLocale,
  type PushPayload,
} from './payload';
import type { PushTarget, SendResult } from './webpush';

type Send = (
  target: PushTarget,
  payload: PushPayload,
  options: { topic: string; urgency: 'normal' | 'high'; ttl?: number },
) => Promise<SendResult>;

type Plan = {
  orgId: string;
  key: string;
  kind: Exclude<PushKind, 'test'>;
  tag: string;
  url: string;
  members: string[];
  agent?: string | undefined;
  title?: string | undefined;
  /** Texto pronto por idioma do dispositivo (vence `title`). */
  titleByLocale?: Record<PushLocale, string>;
  ttl?: number;
};

const DAY = 24 * 3600;
const PREF_COLUMN = {
  approval: schema.pushSubscriptions.notifyApproval,
  blocked: schema.pushSubscriptions.notifyBlocked,
  done: schema.pushSubscriptions.notifyDone,
  whatsapp: schema.pushSubscriptions.notifyWhatsapp,
} as const;

const taskUrl = (taskId: string) => `/tasks?task=${encodeURIComponent(taskId)}`;
const channelUrl = (channelId: string) =>
  `/channels/${encodeURIComponent(channelId)}`;

export function createPushDispatcher(deps: {
  db: Db;
  send: Send;
  log?: (message: string, meta: Record<string, unknown>) => void;
  now?: () => Date;
}) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((m, meta) => console.warn(m, meta));
  let handled = 0;

  // Mesma regra de `memberCanSeeTask` do gateway: sem canal de origem, criador, responsável ou membro do canal.
  const canSeeTask = async (
    orgId: string,
    memberId: string,
    taskId: string,
  ) => {
    const [task] = await db
      .select({
        originChannelId: schema.tasks.originChannelId,
        createdByMemberId: schema.tasks.createdByMemberId,
        assigneeMemberId: schema.tasks.assigneeMemberId,
      })
      .from(schema.tasks)
      .where(and(eq(schema.tasks.id, taskId), eq(schema.tasks.orgId, orgId)));
    if (!task) return false;
    if (
      !task.originChannelId ||
      task.createdByMemberId === memberId ||
      task.assigneeMemberId === memberId
    )
      return true;
    return isChannelMember(orgId, task.originChannelId, memberId);
  };
  const isChannelMember = async (
    orgId: string,
    channelId: string,
    memberId: string,
  ) => {
    const [row] = await db
      .select({ id: schema.channelMembers.id })
      .from(schema.channelMembers)
      .where(
        and(
          eq(schema.channelMembers.orgId, orgId),
          eq(schema.channelMembers.channelId, channelId),
          eq(schema.channelMembers.memberId, memberId),
        ),
      );
    return Boolean(row);
  };
  const owners = async (orgId: string) =>
    (
      await db
        .select({ id: schema.members.id })
        .from(schema.members)
        .where(
          and(
            eq(schema.members.orgId, orgId),
            eq(schema.members.role, 'owner'),
          ),
        )
    ).map((r) => r.id);
  const channelMembers = async (orgId: string, channelId: string) =>
    (
      await db
        .select({ id: schema.channelMembers.memberId })
        .from(schema.channelMembers)
        .where(
          and(
            eq(schema.channelMembers.orgId, orgId),
            eq(schema.channelMembers.channelId, channelId),
          ),
        )
    )
      .map((r) => r.id)
      .filter((id): id is string => !!id);
  const agentName = async (agentId: string | null | undefined) => {
    if (!agentId) return undefined;
    const [row] = await db
      .select({ name: schema.agents.name })
      .from(schema.agents)
      .where(eq(schema.agents.id, agentId));
    return row?.name;
  };
  const filterAsync = async (
    ids: string[],
    test: (id: string) => Promise<boolean>,
  ) => {
    const unique = [...new Set(ids)];
    const keep = await Promise.all(unique.map(test));
    return unique.filter((_, i) => keep[i]);
  };

  /** Aprovação pendente: quem pediu e quem responde pela tarefa; sem ninguém, os donos (R9). */
  const planApproval = async (
    orgId: string,
    approvalId: string,
  ): Promise<Plan | null> => {
    const [row] = await db
      .select({ approval: schema.approvals, run: schema.agentRuns })
      .from(schema.approvals)
      .innerJoin(
        schema.agentRuns,
        eq(schema.agentRuns.id, schema.approvals.runId),
      )
      .where(
        and(
          eq(schema.approvals.id, approvalId),
          eq(schema.approvals.orgId, orgId),
        ),
      );
    if (!row) return null;
    const { approval, run } = row;
    if (approval.status !== 'pending' || approval.expiresAt <= now())
      return null;
    const [trigger] = await db
      .select({ authorMemberId: schema.messages.authorMemberId })
      .from(schema.messages)
      .where(eq(schema.messages.id, run.triggerMessageId));
    const [task] = run.taskId
      ? await db
          .select({
            createdByMemberId: schema.tasks.createdByMemberId,
            assigneeMemberId: schema.tasks.assigneeMemberId,
          })
          .from(schema.tasks)
          .where(eq(schema.tasks.id, run.taskId))
      : [];
    const ownerIds = await owners(orgId);
    let members: string[];
    if (approval.deciderScope === 'owner') members = ownerIds;
    else {
      const candidates = [
        trigger?.authorMemberId,
        task?.createdByMemberId,
        task?.assigneeMemberId,
      ].filter((id): id is string => !!id);
      const isAddRule = approval.toolName === 'add_rule';
      // Subconjunto de quem pode decidir (`decideApproval` no gateway).
      members = await filterAsync(candidates, async (id) =>
        isAddRule
          ? !!approval.channelId &&
            (await isChannelMember(orgId, approval.channelId, id))
          : ownerIds.includes(id) ||
            id === trigger?.authorMemberId ||
            (!!run.taskId && (await canSeeTask(orgId, id, run.taskId))),
      );
      if (members.length === 0)
        members = isAddRule
          ? approval.channelId
            ? await channelMembers(orgId, approval.channelId)
            : []
          : ownerIds;
    }
    const ttl = Math.max(
      60,
      Math.min(
        DAY,
        Math.floor((approval.expiresAt.getTime() - now().getTime()) / 1000),
      ),
    );
    return {
      orgId,
      key: `approval:${approval.id}`,
      kind: 'approval',
      tag: `approval:${approval.id}`,
      url: approval.channelId
        ? channelUrl(approval.channelId)
        : run.taskId
          ? taskUrl(run.taskId)
          : '/',
      members,
      agent: await agentName(approval.agentId),
      title: approval.title,
      ttl,
    };
  };

  /** Pergunta pendente: só para a pessoa perguntada, se ainda pode responder (canal ou tarefa). */
  const planQuestion = async (
    orgId: string,
    questionId: string,
  ): Promise<Plan | null> => {
    const [row] = await db
      .select({
        question: schema.agentQuestions,
        taskId: schema.agentRuns.taskId,
      })
      .from(schema.agentQuestions)
      .innerJoin(
        schema.agentRuns,
        eq(schema.agentRuns.id, schema.agentQuestions.runId),
      )
      .where(
        and(
          eq(schema.agentQuestions.id, questionId),
          eq(schema.agentQuestions.orgId, orgId),
        ),
      );
    if (!row) return null;
    const { question, taskId } = row;
    if (question.status !== 'pending' || question.expiresAt <= now())
      return null;
    const member = question.askedMemberId;
    const canAnswer =
      (!!question.channelId &&
        (await isChannelMember(orgId, question.channelId, member))) ||
      (!!taskId && (await canSeeTask(orgId, member, taskId)));
    return {
      orgId,
      key: `question:${question.id}`,
      kind: 'blocked',
      tag: `question:${question.id}`,
      url: taskId
        ? taskUrl(taskId)
        : question.channelId
          ? channelUrl(question.channelId)
          : '/',
      members: canAnswer ? [member] : [],
      agent: await agentName(question.agentId),
      title: question.question,
    };
  };

  /** Notificação de tarefa travada/entregue (já vai para um membro): confere se ele vê a tarefa. */
  const planTask = async (
    orgId: string,
    memberId: string,
    kind: 'blocked' | 'done',
    taskId: string,
    title: string,
  ): Promise<Plan | null> => {
    if (!(await canSeeTask(orgId, memberId, taskId))) return null;
    const [task] = await db
      .select({ assigneeAgentId: schema.tasks.assigneeAgentId })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskId));
    const minute = Math.floor(now().getTime() / 60_000);
    return {
      orgId,
      key: `${kind}:${taskId}:${memberId}:${minute}`,
      kind,
      tag: `${kind}:${taskId}`,
      url: taskUrl(taskId),
      members: [memberId],
      agent: await agentName(task?.assigneeAgentId),
      title,
    };
  };

  /**
   * Passo 12 · 20 (R7): o motor pausou o agente por orçamento. Vai aos donos da org e ao dono do agente
   * (`notify_blocked`); uma vez por pausa (`budget_paused_at`). Se a pausa já saiu, não avisa.
   */
  const planBudgetPaused = async (
    orgId: string,
    agentId: string,
  ): Promise<Plan | null> => {
    const [agent] = await db
      .select({
        handle: schema.agents.handle,
        ownerMemberId: schema.agents.ownerMemberId,
        pausedAt: schema.agents.budgetPausedAt,
      })
      .from(schema.agents)
      .where(
        and(eq(schema.agents.id, agentId), eq(schema.agents.orgId, orgId)),
      );
    if (!agent?.pausedAt) return null;
    const members = [
      ...new Set([
        ...(await owners(orgId)),
        ...(agent.ownerMemberId ? [agent.ownerMemberId] : []),
      ]),
    ];
    return {
      orgId,
      key: `budget:${agentId}:${agent.pausedAt.toISOString()}`,
      kind: 'blocked',
      tag: `budget:${agentId}`,
      url: '/costs',
      members,
      titleByLocale: {
        'pt-BR': `@${agent.handle} estourou o orçamento e foi pausado.`,
        'en-US': `@${agent.handle} went over budget and was paused.`,
      },
    };
  };

  /** GUI-55 (R5): mensagem de WhatsApp que precisa do dono; um aviso por conversa a cada 5 min. */
  const planWhatsapp = async (
    orgId: string,
    conversationId: string,
    messageId: string,
  ): Promise<Plan | null> => {
    const [row] = await db
      .select({
        title: schema.whatsappConversations.title,
        jid: schema.whatsappConversations.jid,
        isPrivate: schema.whatsappConversations.isPrivate,
        body: schema.whatsappMessages.body,
      })
      .from(schema.whatsappMessages)
      .innerJoin(
        schema.whatsappConversations,
        eq(
          schema.whatsappConversations.id,
          schema.whatsappMessages.conversationId,
        ),
      )
      .where(
        and(
          eq(schema.whatsappMessages.id, messageId),
          eq(schema.whatsappMessages.orgId, orgId),
          eq(schema.whatsappConversations.id, conversationId),
        ),
      );
    if (!row || row.isPrivate) return null;
    const window = Math.floor(now().getTime() / 300_000);
    return {
      orgId,
      key: `whatsapp:${conversationId}:${window}`,
      kind: 'whatsapp',
      tag: `whatsapp:${conversationId}`,
      url: `/whatsapp?c=${encodeURIComponent(conversationId)}`,
      members: await owners(orgId),
      agent: row.title ?? row.jid.split('@')[0] ?? undefined,
      title: row.body || undefined,
    };
  };

  // GUI-62 (R4): prazo vencido vai ao responsável (pessoa) ou aos donos, só uma vez por prazo.
  const planInboxOverdue = async (
    orgId: string,
    conversationId: string,
    memberIds: string[],
  ): Promise<Plan | null> => {
    const [row] = await db
      .select({
        title: schema.whatsappConversations.title,
        jid: schema.whatsappConversations.jid,
        isPrivate: schema.whatsappConversations.isPrivate,
        dueAt: schema.whatsappConversations.responseDueAt,
      })
      .from(schema.whatsappConversations)
      .where(
        and(
          eq(schema.whatsappConversations.id, conversationId),
          eq(schema.whatsappConversations.orgId, orgId),
        ),
      );
    if (!row || row.isPrivate || !memberIds.length) return null;
    const name = row.title ?? row.jid.split('@')[0] ?? '';
    return {
      orgId,
      key: `whatsapp-overdue:${conversationId}:${row.dueAt?.getTime() ?? 0}`,
      kind: 'whatsapp',
      tag: `whatsapp-overdue:${conversationId}`,
      url: `/atendimento?c=${encodeURIComponent(conversationId)}`,
      members: memberIds,
      titleByLocale: {
        'pt-BR': `Prazo de resposta vencido: ${name}`,
        'en-US': `Reply time is up: ${name}`,
      },
    };
  };

  const planFor = async (ref: EventReference): Promise<Plan | null> => {
    if (ref.type === 'whatsapp.inbox_overdue')
      return planInboxOverdue(ref.orgId, ref.conversationId, ref.memberIds);
    if (ref.type === 'whatsapp.attention')
      return planWhatsapp(ref.orgId, ref.conversationId, ref.messageId);
    if (ref.type === 'agent.budget_paused')
      return planBudgetPaused(ref.orgId, ref.agentId);
    if (ref.type === 'approval.updated')
      return planApproval(ref.orgId, ref.approvalId);
    if (ref.type === 'question.updated')
      return planQuestion(ref.orgId, ref.questionId);
    if (
      ref.type === 'notification' &&
      ref.memberId &&
      (ref.kind === 'task_done' || ref.kind === 'task_blocked')
    )
      return planTask(
        ref.orgId,
        ref.memberId,
        ref.kind === 'task_done' ? 'done' : 'blocked',
        ref.taskId,
        ref.title,
      );
    return null;
  };

  const claim = async (key: string) => {
    const rows = await db
      .insert(schema.pushDispatches)
      .values({ key })
      .onConflictDoNothing()
      .returning({ key: schema.pushDispatches.key });
    if (++handled % 50 === 0)
      await db
        .delete(schema.pushDispatches)
        .where(
          lt(
            schema.pushDispatches.createdAt,
            new Date(now().getTime() - 7 * DAY * 1000),
          ),
        );
    return rows.length > 0;
  };

  async function handle(ref: EventReference): Promise<void> {
    const plan = await planFor(ref);
    if (!plan || plan.members.length === 0) return;
    if (!(await claim(plan.key))) return;
    const subscriptions = await db
      .select()
      .from(schema.pushSubscriptions)
      .where(
        and(
          eq(schema.pushSubscriptions.orgId, plan.orgId),
          inArray(schema.pushSubscriptions.memberId, plan.members),
          eq(PREF_COLUMN[plan.kind], true),
        ),
      );
    await Promise.all(
      subscriptions.map(async (sub) => {
        const locale: PushLocale = sub.locale === 'en-US' ? 'en-US' : 'pt-BR';
        const title = plan.titleByLocale?.[locale] ?? plan.title;
        const payload: PushPayload = {
          v: 1,
          kind: plan.kind,
          tag: plan.tag,
          url: plan.url,
          locale,
          ...(sub.showPreview && plan.agent
            ? { agent: clip(plan.agent, 40) }
            : {}),
          ...(sub.showPreview && title ? { title: clip(title, 80) } : {}),
        };
        const result = await deps.send(sub, payload, {
          topic: plan.tag,
          urgency: plan.kind === 'done' ? 'normal' : 'high',
          ...(plan.ttl ? { ttl: plan.ttl } : {}),
        });
        if (result.result === 'gone')
          await db
            .delete(schema.pushSubscriptions)
            .where(eq(schema.pushSubscriptions.id, sub.id));
        else if (result.result === 'error')
          log('push delivery failed', {
            kind: plan.kind,
            status: result.status ?? null,
          });
      }),
    );
  }

  return {
    /** Nunca lança: falha de envio ou de leitura vai ao log (o barramento não pode cair). */
    async handle(ref: EventReference) {
      try {
        await handle(ref);
      } catch (error) {
        log('push dispatch failed', {
          eventType: ref.type,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}
