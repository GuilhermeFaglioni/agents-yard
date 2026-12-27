import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageCircleQuestion, ShieldAlert } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, type ChatApi } from '../chat/api';
import type {
  DecisionsDTO,
  DecisionsOf,
  MyDayDTO,
  MyDayScope,
} from '../chat/types';
import { agentRulesKey } from '../rules/cache';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';
import { ApprovalCard } from './ApprovalCard';
import { QuestionCard } from './QuestionCard';

// Passo 15 · 08: decisões pendentes fora do "Meu dia". Spec: docs/specs/passo-15/08-decisoes-visiveis.md.

/** Chave do cache do "Meu dia"; o tempo real invalida pelo prefixo `['myDay', orgId]`. */
export const myDayKey = (orgId: string, scope?: MyDayScope) =>
  scope ? ['myDay', orgId, scope] : ['myDay', orgId];

export type CardError = 'forbidden' | 'failed' | 'ruleLimit';
type Approval = MyDayDTO['approvals'][number];
type Question = DecisionsDTO['questions'][number];

/** Cartão de aprovação ligado à API; 409 (decidido em outro lugar) só relê. */
export function ApprovalBox({
  api,
  orgId,
  approval,
  isOwner,
  onDone,
}: {
  api: ChatApi;
  orgId: string;
  approval: Approval;
  isOwner: boolean;
  onDone: () => void;
}) {
  const [error, setError] = useState<CardError>();
  return (
    <ApprovalCard
      approval={approval}
      error={error}
      isOwner={isOwner}
      agentName={approval.agent.name}
      onDecide={async (id, decision, opts) => {
        setError(undefined);
        try {
          if (opts) await api.decideApproval(orgId, id, decision, opts);
          else await api.decideApproval(orgId, id, decision);
          onDone();
        } catch (e) {
          if (
            e instanceof ApiError &&
            e.status === 409 &&
            e.code === 'rule_limit'
          )
            setError('ruleLimit');
          else if (e instanceof ApiError && e.status === 409) onDone();
          else
            setError(
              e instanceof ApiError && e.status === 403
                ? 'forbidden'
                : 'failed',
            );
        }
      }}
    />
  );
}

/** Cartão de pergunta ligado à API, com "lembrar como regra". */
export function QuestionBox({
  api,
  orgId,
  item,
  onDone,
}: {
  api: ChatApi;
  orgId: string;
  item: Question;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<CardError>();
  return (
    <QuestionCard
      question={item.question}
      error={error}
      onAnswer={async (id, answer, opts) => {
        setError(undefined);
        try {
          await api.answerQuestion(orgId, id, answer);
        } catch (e) {
          if (e instanceof ApiError && e.status === 409) onDone();
          else
            setError(
              e instanceof ApiError && e.status === 403
                ? 'forbidden'
                : 'failed',
            );
          return;
        }
        if (opts?.rememberRule) {
          try {
            await api.createRule(orgId, item.agent.id, opts.rememberRule);
            void qc.invalidateQueries({
              queryKey: agentRulesKey(orgId, item.agent.id),
            });
            toast.push({ tone: 'ok', text: t('ruleFromAnswerSaved') });
          } catch {
            toast.push({ tone: 'bad', text: t('ruleFromAnswerFailed') });
          }
        }
        onDone();
      }}
    />
  );
}

/** Pedidos e perguntas pendentes de um agente ou de uma tarefa; nada pendente, nada na tela. */
export function PendingDecisions({
  api,
  orgId,
  isOwner,
  of,
  exceptChannelId,
  onOpenTask,
}: {
  api: ChatApi;
  orgId: string;
  isOwner: boolean;
  of: DecisionsOf;
  /** Já aparecem na conversa deste canal. */
  exceptChannelId?: string;
  onOpenTask?: ((taskId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const titleId = useId();
  const decisions = useQuery({
    // sob o prefixo do "Meu dia": os mesmos eventos revalidam
    queryKey: [...myDayKey(orgId), 'decisions', of],
    queryFn: () => api.decisions(orgId, of),
    enabled: !!orgId,
  });
  const elsewhere = (item: { channelId: string | null }) =>
    !exceptChannelId || item.channelId !== exceptChannelId;
  const approvals = (decisions.data?.approvals ?? []).filter(elsewhere);
  const questions = (decisions.data?.questions ?? []).filter(elsewhere);
  if (!approvals.length && !questions.length) return null;
  const refresh = () =>
    void qc.invalidateQueries({ queryKey: myDayKey(orgId) });
  const open = (taskId: string | null) =>
    taskId && onOpenTask ? (
      <Button size="sm" variant="ghost" onClick={() => onOpenTask(taskId)}>
        {t('pendingOpenTask')}
      </Button>
    ) : null;
  return (
    <section className="ay-pending" aria-labelledby={titleId}>
      <h3 id={titleId}>{t('pendingTitle')}</h3>
      <ul>
        {approvals.map((approval) => (
          <li key={approval.id}>
            <p className="ay-myday-meta">
              <ShieldAlert aria-hidden="true" size={14} />
              {t('myDayApprovalFrom', { handle: approval.agent.handle })}
              {open(approval.taskId)}
            </p>
            <ApprovalBox
              api={api}
              orgId={orgId}
              approval={approval}
              isOwner={isOwner}
              onDone={refresh}
            />
          </li>
        ))}
        {questions.map((item) => (
          <li key={item.id}>
            <p className="ay-myday-meta">
              <MessageCircleQuestion aria-hidden="true" size={14} />
              {t('myDayQuestionFrom', { handle: item.agent.handle })}
              {open(item.taskId)}
            </p>
            <QuestionBox api={api} orgId={orgId} item={item} onDone={refresh} />
          </li>
        ))}
      </ul>
    </section>
  );
}
