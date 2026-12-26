/** Spec: docs/specs/workflows/06-workflow-por-conversa.md (A11, A12). */
import '../testDom';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  diffWorkflowDefinitions,
  workflowLeadExample,
} from '@agents-yard/protocol';
import type { ChatApi } from '../chat/api';
import type { AgentDTO } from '../chat/types';
import { Harness, T } from '../testShell';
import { WorkflowDraftView } from './drafts';
import type {
  WorkflowApi,
  WorkflowDraftDetailDTO,
  WorkflowDraftDTO,
} from './types';
import { WorkflowsView } from './WorkflowsPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);
const realMatchMedia = window.matchMedia;
afterEach(() => {
  window.matchMedia = realMatchMedia;
});
const narrow = () => {
  window.matchMedia = ((query: string) => ({
    matches: !/min-width/.test(query),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })) as unknown as typeof window.matchMedia;
};
beforeEach(narrow);

const agent = { id: 'ag1', name: 'Yardie', handle: 'yardie' } as AgentDTO;
const ISO = '2026-12-21T12:00:00.000Z';
const lead = workflowLeadExample('ag1');
const draft: WorkflowDraftDTO = {
  id: 'd1',
  workflowId: null,
  baseVersionId: null,
  name: 'Leads do WhatsApp',
  request: 'Quando chegar lead no WhatsApp, classifica e responde',
  definition: lead,
  status: 'pending',
  proposedByAgentId: 'bot',
  channelId: 'c1',
  publishedVersionId: null,
  createdAt: ISO,
  decidedAt: null,
};

function fakeApi(over: Partial<WorkflowApi> = {}): ChatApi {
  const fail = async () => {
    throw new Error('not stubbed');
  };
  const wf: WorkflowApi = {
    workflows: async () => [],
    workflow: fail,
    createWorkflow: fail,
    publishWorkflow: fail,
    startWorkflowRun: fail,
    workflowRuns: async () => [],
    workflowRun: fail,
    retryWorkflowStep: fail,
    decideApproval: fail,
    ...over,
  };
  return {
    agents: async () => [agent],
    routines: async () => [],
    workflowsApi: wf,
  } as unknown as ChatApi;
}

describe('rascunhos do bot (GUI-61)', () => {
  it('A11: a lista de Workflows mostra os rascunhos pendentes com link', async () => {
    const opened: string[] = [];
    render(
      <Harness shell={false}>
        <WorkflowsView
          api={fakeApi({ workflowDrafts: async () => [draft] })}
          orgId="o1"
          isOwner
          onOpen={() => {}}
          onOpenRoutine={() => {}}
          onOpenDraft={(id) => opened.push(id)}
        />
      </Harness>,
    );
    const list = await screen.findByRole('list', { name: T('wfDraftsLabel') });
    fireEvent.click(
      within(list).getByRole('button', { name: /Leads do WhatsApp/ }),
    );
    expect(opened).toEqual(['d1']);
  });

  it('A12: mostra pedido e passos; Publicar chama a API e abre o workflow', async () => {
    const published: string[] = [];
    const after: string[] = [];
    const detail: WorkflowDraftDetailDTO = {
      draft,
      current: null,
      diff: diffWorkflowDefinitions(null, lead),
      stale: false,
    };
    render(
      <Harness shell={false}>
        <WorkflowDraftView
          api={fakeApi({
            workflowDraft: async () => detail,
            publishWorkflowDraft: async (_o, id) => {
              published.push(id);
              return { workflowId: 'w9', versionId: 'v1' };
            },
          })}
          orgId="o1"
          draftId="d1"
          isOwner
          onBack={() => {}}
          onOpenWorkflow={(id) => after.push(id)}
        />
      </Harness>,
    );
    expect(await screen.findByText(draft.request)).toBeTruthy();
    const steps = screen.getByRole('list', { name: T('wfDraftSteps') });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByText(T('wfDraftNotPublished'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('wfDraftPublish') }));
    await waitFor(() => expect(after).toEqual(['w9']));
    expect(published).toEqual(['d1']);
  });

  it('A12: mudança mostra a diferença; Descartar chama a API; membro não publica', async () => {
    const current = workflowLeadExample('ag1');
    const proposal = {
      ...current,
      nodes: [
        ...current.nodes.map((n) =>
          n.id === 'esperar' ? { ...n, seconds: 3 * 86400 } : n,
        ),
        {
          id: 'avisar',
          type: 'message' as const,
          channel: 'app' as const,
          to: 'c1',
          text: 'Lead respondido',
        },
      ],
      edges: [...current.edges, { from: 'responder', to: 'avisar' }],
    };
    const change: WorkflowDraftDetailDTO = {
      draft: {
        ...draft,
        workflowId: 'w1',
        baseVersionId: 'v1',
        definition: proposal,
      },
      current,
      diff: diffWorkflowDefinitions(current, proposal),
      stale: false,
    };
    const discarded: string[] = [];
    const view = render(
      <Harness shell={false}>
        <WorkflowDraftView
          api={fakeApi({
            workflowDraft: async () => change,
            discardWorkflowDraft: async (_o, id) => {
              discarded.push(id);
            },
          })}
          orgId="o1"
          draftId="d1"
          isOwner
          onBack={() => {}}
          onOpenWorkflow={() => {}}
        />
      </Harness>,
    );
    const diff = await screen.findByRole('list', { name: T('wfDraftDiff') });
    expect(
      within(diff).getByText(
        T('wfDraftAddedNode', { label: T('wfStepMessage'), id: 'avisar' }),
        { exact: false },
      ),
    ).toBeTruthy();
    expect(within(diff).getByText(/responder → avisar/)).toBeTruthy();
    // O campo alterado aparece com nome legível, não o nome interno.
    expect(
      within(diff).getByText(new RegExp(T('wfDraftFields.seconds'))),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('wfDraftDiscard') }));
    await waitFor(() => expect(discarded).toEqual(['d1']));
    view.unmount();

    render(
      <Harness shell={false}>
        <WorkflowDraftView
          api={fakeApi({ workflowDraft: async () => change })}
          orgId="o1"
          draftId="d1"
          isOwner={false}
          onBack={() => {}}
          onOpenWorkflow={() => {}}
        />
      </Harness>,
    );
    expect(await screen.findByText(T('wfDraftOwnerOnly'))).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: T('wfDraftPublish') }),
    ).toBeNull();
  });
});
