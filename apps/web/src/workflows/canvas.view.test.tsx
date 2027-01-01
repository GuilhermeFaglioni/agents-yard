/** Spec: docs/specs/workflows/03-editor-em-canvas.md (A6–A9). */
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
/** Largura da tela e um matchMedia que a respeita (outros testes trocam o matchMedia global). */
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
const ISO = '2026-12-18T12:00:00.000Z';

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

const definition: WorkflowDefinition = {
  version: 1,
  trigger: { kind: 'manual' },
  start: 'agent-1',
  nodes: [
    {
      id: 'agent-1',
      type: 'agent',
      agentId: 'ag1',
      title: 'Pesquisar',
      criteria: ['3 preços'],
    },
    { id: 'condition-1', type: 'condition', expression: 'true' },
    {
      id: 'agent-2',
      type: 'agent',
      agentId: 'ag1',
      title: 'Resumir',
      criteria: ['Resumo'],
    },
  ],
  edges: [
    { from: 'agent-1', to: 'condition-1' },
    { from: 'condition-1', to: 'agent-2', branch: 'true' },
  ],
  layout: {
    'agent-1': { x: 0, y: 0 },
    'condition-1': { x: 280, y: 0 },
    'agent-2': { x: 560, y: 0 },
  },
};

function editor(wf: WorkflowApi, workflowId: string | null = 'w1') {
  const created: string[] = [];
  render(
    <Harness shell={false}>
      <WorkflowEditorView
        api={api(wf)}
        orgId="o1"
        workflowId={workflowId}
        isOwner
        onBack={() => {}}
        onCreated={(id) => created.push(id)}
      />
    </Harness>,
  );
  return created;
}

const nodeLabel = (type: string, title: string, status?: string) =>
  [type, title, status].filter(Boolean).join(' · ');

describe('editor em canvas', () => {
  it('A6: no desktop monta o exemplo no canvas, publica com layout e a lista mostra os mesmos passos', async () => {
    viewport(1280);
    let sent: { name: string; definition: WorkflowDefinition } | null = null;
    const wf = fakeWorkflowApi({
      createWorkflow: async (_org, input) => {
        sent = input;
        return { workflow: { id: 'w1' } as never };
      },
    });
    const created = editor(wf, null);
    expect(
      screen.getByRole('radio', { name: T('wfModeCanvas') }),
    ).toHaveProperty('checked', true);
    fireEvent.change(screen.getByLabelText(T('wfName')), {
      target: { value: 'Cotação' },
    });
    const canvas = screen.getByRole('region', { name: T('wfCanvasLabel') });
    fireEvent.click(
      within(canvas).getByRole('button', { name: `+ ${T('wfAddAgent')}` }),
    );
    const panel = await screen.findByRole('complementary', {
      name: `${T('wfStepAgent')} agent-1`,
    });
    await waitFor(() =>
      expect(
        within(panel).getByRole('option', { name: 'Yardie' }),
      ).toBeTruthy(),
    );
    fireEvent.change(within(panel).getByLabelText(T('wfAgent')), {
      target: { value: 'ag1' },
    });
    fireEvent.change(within(panel).getByLabelText(T('wfTaskTitle')), {
      target: { value: 'Pesquisar' },
    });
    fireEvent.change(within(panel).getByLabelText(T('wfCriteria')), {
      target: { value: '3 preços' },
    });
    expect(
      within(canvas).getByRole('group', {
        name: nodeLabel(T('wfStepAgent'), 'Pesquisar', T('wfStartBadge')),
      }),
    ).toBeTruthy();
    fireEvent.click(
      within(canvas).getByRole('button', { name: `+ ${T('wfAddCondition')}` }),
    );
    // Ligar pelo teclado: o painel tem "Ligar a" com o ramo da Condição.
    const condPanel = await screen.findByRole('complementary', {
      name: `${T('wfStepCondition')} condition-1`,
    });
    fireEvent.click(
      within(condPanel).getByRole('button', {
        name: `${T('wfAddAgent')} · ${T('wfBranchYes')}`,
      }),
    );
    const agentPanel = await screen.findByRole('complementary', {
      name: `${T('wfStepAgent')} agent-2`,
    });
    fireEvent.change(within(agentPanel).getByLabelText(T('wfAgent')), {
      target: { value: 'ag1' },
    });
    fireEvent.change(within(agentPanel).getByLabelText(T('wfTaskTitle')), {
      target: { value: 'Resumir' },
    });
    fireEvent.change(within(agentPanel).getByLabelText(T('wfCriteria')), {
      target: { value: 'Resumo' },
    });
    // Conectar agent-1 → condition-1 pelo painel do primeiro nó.
    fireEvent.click(
      within(canvas).getByRole('group', {
        name: nodeLabel(T('wfStepAgent'), 'Pesquisar', T('wfStartBadge')),
      }),
    );
    const firstPanel = await screen.findByRole('complementary', {
      name: `${T('wfStepAgent')} agent-1`,
    });
    fireEvent.change(within(firstPanel).getByLabelText(T('wfConnectTo')), {
      target: { value: 'condition-1' },
    });
    fireEvent.click(screen.getByRole('radio', { name: T('wfModeList') }));
    expect(
      await screen.findByRole('listitem', {
        name: `${T('wfStepAgent')} agent-2`,
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('wfPublishFirst') }));
    await waitFor(() => expect(created).toEqual(['w1']));
    const payload = sent as unknown as {
      definition: WorkflowDefinition;
    };
    expect(validateWorkflowDefinition(payload.definition).ok).toBe(true);
    expect(payload.definition.edges).toEqual([
      { from: 'condition-1', to: 'agent-2', branch: 'true' },
      { from: 'agent-1', to: 'condition-1' },
    ]);
    expect(Object.keys(payload.definition.layout ?? {}).sort()).toEqual([
      'agent-1',
      'agent-2',
      'condition-1',
    ]);
  });

  it('A7: com execução aberta o nó mostra o estado; clicar mostra a configuração e o último resultado', async () => {
    viewport(1280);
    const run: WorkflowRunDTO = {
      id: 'r1',
      workflowId: 'w1',
      status: 'running',
      triggerKind: 'manual',
      input: {},
      stepCount: 2,
      errorCode: null,
      createdAt: ISO,
      finishedAt: null,
    };
    const step = (over: Partial<WorkflowStepDTO>): WorkflowStepDTO => ({
      id: 's1',
      nodeId: 'agent-1',
      seq: 1,
      status: 'succeeded',
      input: {},
      output: { precos: 3 },
      errorCode: null,
      taskId: null,
      createdAt: ISO,
      finishedAt: ISO,
      ...over,
    });
    const wf = fakeWorkflowApi({
      workflow: async () => ({
        workflow: { id: 'w1', name: 'Cotação', triggerKind: 'manual' } as never,
        version: { id: 'v1', version: 1, definition, createdAt: ISO },
      }),
      workflowRuns: async () => [run],
      workflowRun: async () => ({
        run,
        steps: [
          step({}),
          step({
            id: 's2',
            nodeId: 'condition-1',
            seq: 2,
            status: 'pending',
            output: null,
          }),
        ],
      }),
    });
    editor(wf);
    const canvas = await screen.findByRole('region', {
      name: T('wfCanvasLabel'),
    });
    const done = await within(canvas).findByRole('group', {
      name: nodeLabel(
        T('wfStepAgent'),
        'Pesquisar',
        `${T('wfStartBadge')} · ${T('wfStatus_succeeded')}`,
      ),
    });
    expect(
      within(canvas).getByRole('group', {
        name: nodeLabel(T('wfStepCondition'), 'true', T('wfStatus_pending')),
      }),
    ).toBeTruthy();
    fireEvent.click(done);
    const panel = await screen.findByRole('complementary', {
      name: `${T('wfStepAgent')} agent-1`,
    });
    expect(
      (within(panel).getByLabelText(T('wfTaskTitle')) as HTMLInputElement)
        .value,
    ).toBe('Pesquisar');
    expect(within(panel).getByText(T('wfLastResult'))).toBeTruthy();
    expect(within(panel).getByText(/"precos": 3/)).toBeTruthy();
  });

  it('A8: os nós têm rótulo acessível e Delete no nó selecionado o apaga', async () => {
    viewport(1280);
    const wf = fakeWorkflowApi({
      workflow: async () => ({
        workflow: { id: 'w1', name: 'Cotação', triggerKind: 'manual' } as never,
        version: { id: 'v1', version: 1, definition, createdAt: ISO },
      }),
    });
    editor(wf);
    const canvas = await screen.findByRole('region', {
      name: T('wfCanvasLabel'),
    });
    const node = await within(canvas).findByRole('group', {
      name: nodeLabel(T('wfStepAgent'), 'Resumir'),
    });
    expect(node.getAttribute('tabindex')).toBe('0');
    fireEvent.click(node);
    fireEvent.keyDown(node, { key: 'Delete', code: 'Delete' });
    // A remoção do React Flow passa por uma promessa; espera o canvas redesenhar. Compara só os ids:
    // falhar com o elemento faz o Bun imprimir a árvore inteira (1,5 GB de registro no CI).
    const ids = () =>
      [...canvas.querySelectorAll('.react-flow__node')].map((n) =>
        n.getAttribute('data-id'),
      );
    for (let i = 0; i < 80 && ids().includes('agent-2'); i++)
      await new Promise((r) => setTimeout(r, 50));
    expect(ids()).not.toContain('agent-2');
    expect(ids()).toContain('agent-1');
  });

  it('GUI-52 A8: o canvas adiciona Para cada, Juntar e Subworkflow e configura tentativa e falha', async () => {
    viewport(1280);
    let sent: WorkflowDefinition | null = null;
    const wf = fakeWorkflowApi({
      workflows: async () => [{ id: 'wf-item', name: 'Por item' }] as never,
      createWorkflow: async (_org, input) => {
        sent = input.definition;
        return { workflow: { id: 'w9' } as never };
      },
    });
    editor(wf, null);
    fireEvent.change(screen.getByLabelText(T('wfName')), {
      target: { value: 'Lote' },
    });
    const canvas = screen.getByRole('region', { name: T('wfCanvasLabel') });
    fireEvent.click(
      within(canvas).getByRole('button', { name: `+ ${T('wfAddForEach')}` }),
    );
    const each = await screen.findByRole('complementary', {
      name: `${T('wfStepForEach')} each-1`,
    });
    await waitFor(() =>
      expect(
        within(each).getByRole('option', { name: 'Por item' }),
      ).toBeTruthy(),
    );
    fireEvent.change(within(each).getByLabelText(T('wfSubworkflow')), {
      target: { value: 'wf-item' },
    });
    fireEvent.change(within(each).getByLabelText(T('wfConcurrency')), {
      target: { value: '4' },
    });
    fireEvent.change(within(each).getByLabelText(T('wfRetryMax')), {
      target: { value: '2' },
    });
    fireEvent.click(within(each).getByLabelText(T('wfContinueOnError')));
    fireEvent.click(within(each).getByRole('button', { name: T('wfAddJoin') }));
    const join = await screen.findByRole('complementary', {
      name: `${T('wfStepJoin')} join-1`,
    });
    fireEvent.change(within(join).getByLabelText(T('wfJoinMode')), {
      target: { value: 'first' },
    });
    fireEvent.click(
      within(canvas).getByRole('group', {
        name: [T('wfStepForEach'), 'input.lista', T('wfStartBadge')].join(
          ' · ',
        ),
      }),
    );
    const again = await screen.findByRole('complementary', {
      name: `${T('wfStepForEach')} each-1`,
    });
    fireEvent.click(
      within(again).getByRole('button', {
        name: `${T('wfAddSubworkflow')} · ${T('wfBranchError')}`,
      }),
    );
    const sub = await screen.findByRole('complementary', {
      name: `${T('wfStepSubworkflow')} sub-1`,
    });
    fireEvent.change(within(sub).getByLabelText(T('wfSubworkflow')), {
      target: { value: 'wf-item' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('wfPublishFirst') }));
    await waitFor(() => expect(sent).not.toBeNull());
    const definition = sent as unknown as WorkflowDefinition;
    expect(validateWorkflowDefinition(definition).ok).toBe(true);
    expect(definition.nodes.find((n) => n.id === 'each-1')).toMatchObject({
      type: 'forEach',
      workflowId: 'wf-item',
      concurrency: 4,
      retry: { max: 2, delaySeconds: 60 },
      onError: 'continue',
    });
    expect(definition.nodes.find((n) => n.id === 'join-1')).toMatchObject({
      mode: 'first',
    });
    expect(definition.edges).toEqual([
      { from: 'each-1', to: 'join-1' },
      { from: 'each-1', to: 'sub-1', branch: 'error' },
    ]);
  });

  it('A9: em 375 px não há alternância e aparece a lista', () => {
    viewport(375);
    editor(fakeWorkflowApi(), null);
    expect(screen.queryByRole('radio', { name: T('wfModeCanvas') })).toBeNull();
    expect(
      screen.queryByRole('region', { name: T('wfCanvasLabel') }),
    ).toBeNull();
    expect(
      screen.getByRole('region', { name: T('wfStepsLabel') }),
    ).toBeTruthy();
  });
});
