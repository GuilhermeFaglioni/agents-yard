/**
 * Rascunhos de workflow montados pelo bot numa conversa (GUI-61): lista na página de Workflows e
 * página do rascunho com desenho, pedido, diferença e os botões Publicar e Descartar.
 * Spec: docs/specs/workflows/06-workflow-por-conversa.md (R7).
 */
import type {
  WorkflowDefinition,
  WorkflowDiff,
  WorkflowNode,
} from '@agents-yard/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Sparkles, Workflow as WorkflowIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import { Button } from '../ui/Button';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import { graphFromDefinition } from './graph';
import { STEP_ICON, STEP_LABEL } from './parts';
import type { WorkflowApi, WorkflowDraftDTO } from './types';
import { WorkflowCanvas } from './WorkflowCanvas';
import { useWide } from './WorkflowsPage';

const draftRoute = getRouteApi('/app/workflows/drafts/$draftId');
export const draftsKey = (orgId: string) => ['workflow-drafts', orgId] as const;

export function WorkflowDraftPage() {
  const { api, me } = draftRoute.useRouteContext();
  const { draftId } = draftRoute.useParams();
  const navigate = useNavigate();
  const org = me.orgs[0];
  return (
    <WorkflowDraftView
      api={api}
      orgId={org?.id ?? ''}
      draftId={draftId}
      isOwner={org?.role === 'owner'}
      onBack={() => void navigate({ to: '/workflows' })}
      onOpenWorkflow={(id) =>
        void navigate({
          to: '/workflows/$workflowId',
          params: { workflowId: id },
        })
      }
    />
  );
}

/** Seção "Rascunhos do bot" da página de Workflows (A11). Some quando não há rascunho. */
export function DraftsSection({
  api,
  orgId,
  onOpenDraft,
}: {
  api: ChatApi;
  orgId: string;
  onOpenDraft: (id: string) => void;
}) {
  const { t } = useTranslation();
  const wf = api.workflowsApi as WorkflowApi | undefined;
  const drafts = useQuery({
    queryKey: draftsKey(orgId),
    queryFn: () => (wf as Required<WorkflowApi>).workflowDrafts(orgId),
    enabled: !!orgId && !!wf?.workflowDrafts,
  });
  if (!drafts.data?.length) return null;
  return (
    <section className="ay-wf-drafts">
      <h3>
        <Sparkles size={15} aria-hidden="true" /> {t('wfDraftsTitle')}
      </h3>
      <p className="muted">{t('wfDraftsLead')}</p>
      <ul className="ay-wf-cards" aria-label={t('wfDraftsLabel')}>
        {drafts.data.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              className="ay-wf-card ay-wf-draft-card"
              onClick={() => onOpenDraft(d.id)}
            >
              <strong>{d.name}</strong>
              <span className="muted ay-wf-draft-request">{d.request}</span>
              <Tag tone={d.workflowId ? 'warn' : 'info'}>
                {d.workflowId ? t('wfDraftChange') : t('wfDraftNew')}
              </Tag>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function nodeDetail(node: WorkflowNode): string {
  switch (node.type) {
    case 'agent':
      return node.title;
    case 'decide':
      return `${node.question} (${node.options.map((o) => o.label).join(' · ')})`;
    case 'approval':
      return node.title;
    case 'message':
      return node.text;
    case 'tool':
      return node.tool;
    case 'condition':
      return node.expression;
    case 'wait':
      return node.mode === 'duration'
        ? formatSeconds(node.seconds)
        : node.mode === 'until'
          ? node.at
          : node.event;
    case 'join':
      return node.mode;
    default:
      return node.workflowId;
  }
}

function formatSeconds(seconds: number) {
  if (seconds % 86400 === 0) return `${seconds / 86400} d`;
  if (seconds % 3600 === 0) return `${seconds / 3600} h`;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}

/** Ordem de leitura: do início, seguindo as ligações; o que sobrar vai ao fim. */
function orderedNodes(definition: WorkflowDefinition) {
  const byId = new Map(definition.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const order: WorkflowNode[] = [];
  const queue = [definition.start];
  while (queue.length) {
    const id = queue.shift() as string;
    const node = byId.get(id);
    if (!node || seen.has(id)) continue;
    seen.add(id);
    order.push(node);
    for (const edge of definition.edges)
      if (edge.from === id) queue.push(edge.to);
  }
  for (const node of definition.nodes) if (!seen.has(node.id)) order.push(node);
  return order;
}

function DraftSteps({ definition }: { definition: WorkflowDefinition }) {
  const { t } = useTranslation();
  const incoming = (id: string) =>
    definition.edges
      .filter((e) => e.to === id && e.branch)
      .map((e) => e.branch);
  return (
    <ol className="ay-wf-draft-steps" aria-label={t('wfDraftSteps')}>
      {orderedNodes(definition).map((node) => {
        const Icon = STEP_ICON[node.type];
        const branches = incoming(node.id);
        return (
          <li key={node.id}>
            <Icon size={16} aria-hidden="true" />
            <div>
              <strong>{t(STEP_LABEL[node.type])}</strong>{' '}
              <span className="muted">{node.id}</span>
              {!!branches.length && (
                <span className="ay-wf-draft-branch">
                  {' '}
                  · {branches.join(', ')}
                </span>
              )}
              <p>{nodeDetail(node)}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function DiffList({
  diff,
  current,
  next,
}: {
  diff: WorkflowDiff;
  current: WorkflowDefinition | null;
  next: WorkflowDefinition;
}) {
  const { t } = useTranslation();
  const label = (node: WorkflowNode) => t(STEP_LABEL[node.type]);
  const nodeIn = (def: WorkflowDefinition | null, id: string) =>
    def?.nodes.find((n) => n.id === id);
  const items = [
    ...(diff.triggerChanged
      ? [{ key: 'trigger', sign: '~', text: t('wfDraftTrigger') }]
      : []),
    ...diff.addedNodes.map((n) => ({
      key: `+${n.id}`,
      sign: '+',
      text: t('wfDraftAddedNode', { label: label(n), id: n.id }),
    })),
    ...diff.removedNodes.map((n) => ({
      key: `-${n.id}`,
      sign: '−',
      text: t('wfDraftRemovedNode', { label: label(n), id: n.id }),
    })),
    ...diff.changedNodes.map((c) => {
      const node = nodeIn(next, c.id) ?? nodeIn(current, c.id);
      return {
        key: `~${c.id}`,
        sign: '~',
        text: t('wfDraftChangedNode', {
          label: node ? label(node) : c.type,
          id: c.id,
          fields: c.fields
            .map((f) => t(`wfDraftFields.${f}`, { defaultValue: f }))
            .join(', '),
        }),
      };
    }),
    ...diff.addedEdges.map((e) => ({
      key: `+e${e.from}${e.to}${e.branch ?? ''}`,
      sign: '+',
      text: t('wfDraftAddedEdge', {
        from: e.from,
        to: e.branch ? `${e.to} (${e.branch})` : e.to,
      }),
    })),
    ...diff.removedEdges.map((e) => ({
      key: `-e${e.from}${e.to}${e.branch ?? ''}`,
      sign: '−',
      text: t('wfDraftRemovedEdge', {
        from: e.from,
        to: e.branch ? `${e.to} (${e.branch})` : e.to,
      }),
    })),
  ];
  if (!items.length) return <p className="muted">{t('wfDraftNoDiff')}</p>;
  return (
    <ul className="ay-wf-diff" aria-label={t('wfDraftDiff')}>
      {items.map((item) => (
        <li key={item.key} data-sign={item.sign}>
          <span className="ay-wf-diff-sign" aria-hidden="true">
            {item.sign}
          </span>{' '}
          {item.text}
        </li>
      ))}
    </ul>
  );
}

/** Página do rascunho (A12): publicar é sempre um clique do owner. */
export function WorkflowDraftView({
  api,
  orgId,
  draftId,
  isOwner,
  onBack,
  onOpenWorkflow,
}: {
  api: ChatApi;
  orgId: string;
  draftId: string;
  isOwner: boolean;
  onBack: () => void;
  onOpenWorkflow: (id: string) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const wide = useWide();
  const wf = api.workflowsApi as WorkflowApi | undefined;
  const detail = useQuery({
    queryKey: ['workflow-draft', orgId, draftId],
    queryFn: () => (wf as Required<WorkflowApi>).workflowDraft(orgId, draftId),
    enabled: !!orgId && !!wf?.workflowDraft,
  });
  const agents = useQuery({
    queryKey: ['agents', orgId],
    queryFn: () => api.agents(orgId),
    enabled: !!orgId,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: draftsKey(orgId) });
    void qc.invalidateQueries({ queryKey: ['workflow-draft', orgId, draftId] });
    void qc.invalidateQueries({ queryKey: ['workflows', orgId] });
  };
  const publish = useMutation({
    mutationFn: () =>
      (wf as Required<WorkflowApi>).publishWorkflowDraft(orgId, draftId),
    onSuccess: (result) => {
      toast.push({ tone: 'ok', text: t('wfDraftPublished') });
      refresh();
      onOpenWorkflow(result.workflowId);
    },
    onError: () => {
      toast.push({ tone: 'bad', text: t('wfDraftFailed') });
      refresh();
    },
  });
  const discard = useMutation({
    mutationFn: () =>
      (wf as Required<WorkflowApi>).discardWorkflowDraft(orgId, draftId),
    onSuccess: () => {
      toast.push({ tone: 'ok', text: t('wfDraftDiscarded') });
      refresh();
      onBack();
    },
    onError: () => toast.push({ tone: 'bad', text: t('wfDraftFailed') }),
  });
  const draft: WorkflowDraftDTO | undefined = detail.data?.draft;
  const graph = useMemo(
    () => (draft ? graphFromDefinition(draft.definition) : null),
    [draft],
  );
  const busy = publish.isPending || discard.isPending;
  return (
    <>
      <header className="ay-chead">
        <h2>
          <span className="hash" aria-hidden="true">
            <WorkflowIcon size={16} aria-hidden="true" />
          </span>{' '}
          {draft ? t('wfDraftTitle', { name: draft.name }) : t('wfDraftsTitle')}
        </h2>
      </header>
      <div className="ay-scroll">
        <div className="ay-wf-page ay-wf-draft">
          <div className="ay-wf-toolbar">
            <Button variant="ghost" onClick={onBack}>
              <ArrowLeft size={15} aria-hidden="true" /> {t('wfDraftBack')}
            </Button>
          </div>
          {detail.isError && (
            <div className="ay-banner warn" role="alert">
              {t('wfDraftLoadFailed')}
            </div>
          )}
          {draft && detail.data && (
            <>
              <section className="ay-wf-draft-request-box">
                <h3>{t('wfDraftRequest')}</h3>
                <p>{draft.request}</p>
                <Tag tone={draft.workflowId ? 'warn' : 'info'}>
                  {draft.workflowId ? t('wfDraftChange') : t('wfDraftNew')}
                </Tag>
              </section>
              {draft.status === 'pending' ? (
                <div
                  className={`ay-banner ${detail.data.stale ? 'warn' : 'info'}`}
                  role="note"
                >
                  {detail.data.stale
                    ? t('wfDraftStale')
                    : t('wfDraftNotPublished')}
                </div>
              ) : (
                <div className="ay-banner info" role="note">
                  {t(`wfDraftClosed_${draft.status}`)}{' '}
                  {draft.status === 'published' && draft.workflowId && (
                    <Button
                      variant="ghost"
                      onClick={() => onOpenWorkflow(draft.workflowId as string)}
                    >
                      {t('wfDraftOpenWorkflow')}
                    </Button>
                  )}
                </div>
              )}
              {draft.workflowId && (
                <section>
                  <h3>{t('wfDraftDiff')}</h3>
                  <DiffList
                    diff={detail.data.diff}
                    current={detail.data.current}
                    next={draft.definition}
                  />
                </section>
              )}
              <section>
                <h3>{t('wfDraftDesign')}</h3>
                {wide && graph ? (
                  <div className="ay-wf-draft-canvas">
                    <WorkflowCanvas
                      graph={graph}
                      setGraph={() => {}}
                      agents={agents.data ?? []}
                      disabled
                      steps={[]}
                    />
                  </div>
                ) : (
                  <DraftSteps definition={draft.definition} />
                )}
              </section>
              {draft.status === 'pending' && (
                <div className="ay-wf-draft-actions">
                  {isOwner ? (
                    <>
                      <Button
                        variant="primary"
                        disabled={busy || detail.data.stale}
                        onClick={() => publish.mutate()}
                      >
                        {t('wfDraftPublish')}
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => discard.mutate()}
                      >
                        {t('wfDraftDiscard')}
                      </Button>
                    </>
                  ) : (
                    <p className="muted">{t('wfDraftOwnerOnly')}</p>
                  )}
                  <span className="muted ay-wf-draft-soon">
                    {t('wfDraftRehearsalSoon')}
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
