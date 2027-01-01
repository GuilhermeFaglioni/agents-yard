/** Spec: docs/specs/workflows/05-nos-ia-ferramenta-aprovacao-mensagem.md (A9). */
import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import {
  validateWorkflowDefinition,
  type WorkflowDefinition,
} from '@agents-yard/protocol';
import type { ChatApi } from '../chat/api';
import type { AgentDTO } from '../chat/types';
import { resetViewport } from '../testDom';
import { Harness, T } from '../testShell';
import type { WorkflowApi, WorkflowRunDTO, WorkflowStepDTO } from './types';
import { WorkflowEditorView } from './WorkflowsPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const realMatchMedia = window.matchMedia;
afterEach(() => {
  window.matchMedia = realMatchMedia;
  resetViewport();
});
const viewport = (width: number) => {
  (
    window as unknown as {
      happyDOM: { setViewport(v: { width: number; height: number }): void };
    }
  ).happyDOM.setViewport({ width, height: 800 });
  window.matchMedia = ((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    const max = /max-width:\s*(\d+)px/.exec(query);
    const matches =
      (!min || width >= Number(min[1])) && (!max || width <= Number(max[1]));
    return {
      matches,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    };
  }) as unknown as typeof window.matchMedia;
};

const agent = { id: 'ag1', name: 'Yardie', handle: 'yardie' } as AgentDTO;
const ISO = '2026-12-19T12:00:00.000Z';

function fakeWorkflowApi(over: Partial<WorkflowApi> = {}): WorkflowApi {
  const fail = async () => {
    throw new Error('not stubbed');
  };
  return {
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
}
const api = (wf: WorkflowApi) =>
  ({
    agents: async () => [agent],
    routines: async () => [],
    workflowsApi: wf,
  }) as unknown as ChatApi;

function editor(wf: WorkflowApi, workflowId: string | null) {
  render(
    <Harness shell={false}>
      <WorkflowEditorView
        api={api(wf)}
        orgId="o1"
        workflowId={workflowId}
        isOwner
        onBack={() => {}}
        onCreated={() => {}}
      />
    </Harness>,
  );
}

describe('nós Decidir com IA, Ferramenta, Aprovação humana e Mensagem', () => {
  it('GUI-68 A9: o canvas adiciona e configura os quatro nós e gera definição válida', async () => {
    viewport(1280);
    let sent: WorkflowDefinition | null = null;
    const wf = fakeWorkflowApi({
      createWorkflow: async (_org, input) => {
        sent = input.definition;
        return { workflow: { id: 'w9' } as never };
      },
    });
    editor(wf, null);
    fireEvent.change(screen.getByLabelText(T('wfName')), {
      target: { value: 'Atendimento' },
    });
    const canvas = screen.getByRole('region', { name: T('wfCanvasLabel') });
    fireEvent.click(
      within(canvas).getByRole('button', { name: `+ ${T('wfAddDecide')}` }),
    );
    const decide = await screen.findByRole('complementary', {
      name: `${T('wfStepDecide')} decide-1`,
    });
    await waitFor(() =>
      expect(
        within(decide).getByRole('option', { name: 'Yardie' }),
      ).toBeTruthy(),
    );
    fireEvent.change(within(decide).getByLabelText(T('wfAgent')), {
      target: { value: 'ag1' },
    });
    fireEvent.change(within(decide).getByLabelText(T('wfQuestion')), {
      target: { value: 'O pedido é urgente?' },
    });
    fireEvent.change(within(decide).getByLabelText(T('wfOptions')), {
      target: { value: 'Responder hoje\nResponder na semana' },
    });
    fireEvent.click(
      within(decide).getByRole('button', {
        name: `${T('wfAddTool')} · Responder hoje`,
      }),
    );
    const tool = await screen.findByRole('complementary', {
      name: `${T('wfStepTool')} tool-1`,
    });
    fireEvent.change(within(tool).getByLabelText(T('wfAgent')), {
      target: { value: 'ag1' },
    });
    fireEvent.change(within(tool).getByLabelText(T('wfToolName')), {
      target: { value: 'github' },
    });
    fireEvent.click(
      within(tool).getByRole('button', { name: T('wfAddApproval') }),
    );
    const approval = await screen.findByRole('complementary', {
      name: `${T('wfStepApproval')} approval-1`,
    });
    fireEvent.change(within(approval).getByLabelText(T('wfApprovalTitle')), {
      target: { value: 'Enviar resposta?' },
    });
    fireEvent.click(
      within(approval).getByRole('button', {
        name: `${T('wfAddMessage')} · ${T('wfBranchApproved')}`,
      }),
    );
    const message = await screen.findByRole('complementary', {
      name: `${T('wfStepMessage')} message-1`,
    });
    fireEvent.change(within(message).getByLabelText(T('wfMessageTo')), {
      target: { value: 'ch-1' },
    });
    fireEvent.change(within(message).getByLabelText(T('wfMessageText')), {
      target: { value: 'Aprovado: {{ input.nome }}' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('wfPublishFirst') }));
    await waitFor(() => expect(sent).not.toBeNull());
    const definition = sent as unknown as WorkflowDefinition;
    expect(validateWorkflowDefinition(definition)).toMatchObject({ ok: true });
    expect(definition.nodes.find((n) => n.id === 'decide-1')).toMatchObject({
      type: 'decide',
      agentId: 'ag1',
      question: 'O pedido é urgente?',
      options: [
        { id: 'responder-hoje', label: 'Responder hoje' },
        { id: 'responder-na-semana', label: 'Responder na semana' },
      ],
    });
    expect(definition.nodes.find((n) => n.id === 'message-1')).toMatchObject({
      type: 'message',
      channel: 'app',
      to: 'ch-1',
      text: 'Aprovado: {{ input.nome }}',
    });
    expect(definition.edges).toEqual([
      { from: 'decide-1', to: 'tool-1', branch: 'responder-hoje' },
      { from: 'tool-1', to: 'approval-1' },
      { from: 'approval-1', to: 'message-1', branch: 'approved' },
    ]);
  });

  it('GUI-68 A9: a linha do tempo mostra Aprovar e Recusar no passo esperando aprovação', async () => {
    viewport(375);
    const decided: string[] = [];
    const definition: WorkflowDefinition = {
      version: 1,
      trigger: { kind: 'manual' },
      start: 'aprova',
      nodes: [{ id: 'aprova', type: 'approval', title: 'Enviar proposta?' }],
      edges: [],
    };
    const run: WorkflowRunDTO = {
      id: 'r1',
      workflowId: 'w1',
      status: 'running',
      triggerKind: 'manual',
      input: {},
      stepCount: 1,
      errorCode: null,
      createdAt: ISO,
      finishedAt: null,
    };
    const step: WorkflowStepDTO = {
      id: 's1',
      nodeId: 'aprova',
      seq: 1,
      status: 'waiting',
      input: {},
      output: {
        approval: {
          title: 'Enviar proposta?',
          detail: 'Cliente Ana',
          expiresAt: ISO,
        },
      },
      errorCode: null,
      taskId: null,
      createdAt: ISO,
      finishedAt: null,
    };
    const wf = fakeWorkflowApi({
      workflow: async () => ({
        workflow: {
          id: 'w1',
          name: 'Proposta',
          triggerKind: 'manual',
        } as never,
        version: { id: 'v1', version: 1, definition, createdAt: ISO },
      }),
      workflowRuns: async () => [run],
      workflowRun: async () => ({ run, steps: [step] }),
      decideApproval: async (_org, id, decision) => {
        decided.push(`${id}:${decision}`);
      },
    });
    editor(wf, 'w1');
    const timeline = await screen.findByRole('list', {
      name: T('wfTimelineLabel'),
    });
    const [row] = within(timeline).getAllByRole('listitem');
    expect(
      within(row as HTMLElement).getByText('Enviar proposta?'),
    ).toBeTruthy();
    expect(within(row as HTMLElement).getByText('Cliente Ana')).toBeTruthy();
    expect(
      within(row as HTMLElement).getByRole('button', { name: T('wfDeny') }),
    ).toBeTruthy();
    fireEvent.click(
      within(row as HTMLElement).getByRole('button', { name: T('wfApprove') }),
    );
    await waitFor(() => expect(decided).toEqual(['s1:approve']));
  });
});
