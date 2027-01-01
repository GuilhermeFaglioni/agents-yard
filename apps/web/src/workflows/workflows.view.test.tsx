/** Spec: docs/specs/workflows/02-editor-em-lista.md (A6–A8). */
import '../testDom';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  validateWorkflowDefinition,
  type WorkflowDefinition,
} from '@agents-yard/protocol';
import type { ChatApi } from '../chat/api';
import type { AgentDTO, RoutineDTO } from '../chat/types';
import { workflowsText } from '../i18n/workflows';
import { resetViewport } from '../testDom';
import { Harness, T } from '../testShell';
import type { WorkflowApi, WorkflowRunDTO, WorkflowStepDTO } from './types';
import { WorkflowEditorView, WorkflowsView } from './WorkflowsPage';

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
// O editor em lista é o do celular; no desktop a tela abre no canvas (GUI-60).
beforeEach(() => viewport(375));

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

function api(wf: WorkflowApi, extra: Partial<ChatApi> = {}): ChatApi {
  return {
    agents: async () => [agent],
    routines: async () => [],
    workflowsApi: wf,
    ...extra,
  } as unknown as ChatApi;
}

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
};

const step = (over: Partial<WorkflowStepDTO>): WorkflowStepDTO => ({
  id: 's1',
  nodeId: 'agent-1',
  seq: 1,
  status: 'succeeded',
  input: {},
  output: null,
  errorCode: null,
  taskId: null,
  createdAt: ISO,
  finishedAt: ISO,
  ...over,
});
const run = (over: Partial<WorkflowRunDTO> = {}): WorkflowRunDTO => ({
  id: 'r1',
  workflowId: 'w1',
  status: 'failed',
  triggerKind: 'manual',
  input: {},
  stepCount: 2,
  errorCode: 'agent_task_canceled',
  createdAt: ISO,
  finishedAt: ISO,
  ...over,
});

describe('workflows na web', () => {
  it('R7: textos com as mesmas chaves em PT-BR e EN-US', () => {
    expect(Object.keys(workflowsText['en-US']).sort()).toEqual(
      Object.keys(workflowsText['pt-BR']).sort(),
    );
  });

  it('A6: cria pela web, sem JSON, o workflow de três nós e publica uma definição válida', async () => {
    let sent: { name: string; definition: WorkflowDefinition } | null = null;
    const created: string[] = [];
    const wf = fakeWorkflowApi({
      createWorkflow: async (_org, input) => {
        sent = input;
        return { workflow: { id: 'w1' } as never };
      },
    });
    render(
      <Harness shell={false}>
        <WorkflowEditorView
          api={api(wf)}
          orgId="o1"
          workflowId={null}
          isOwner
          onBack={() => {}}
          onCreated={(id) => created.push(id)}
        />
      </Harness>,
    );
    fireEvent.change(screen.getByLabelText(T('wfName')), {
      target: { value: 'Cotação' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: `+ ${T('wfAddAgent')}` }),
    );
    const first = await screen.findByRole('listitem', {
      name: `${T('wfStepAgent')} agent-1`,
    });
    await waitFor(() =>
      expect(
        within(first).getByRole('option', { name: 'Yardie' }),
      ).toBeTruthy(),
    );
    fireEvent.change(within(first).getByLabelText(T('wfAgent')), {
      target: { value: 'ag1' },
    });
    fireEvent.change(within(first).getByLabelText(T('wfTaskTitle')), {
      target: { value: 'Pesquisar' },
    });
    fireEvent.change(within(first).getByLabelText(T('wfCriteria')), {
      target: { value: '3 preços' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: `+ ${T('wfAddCondition')}` }),
    );
    // Depois da condição, só os ramos aceitam passos.
    expect(screen.getByText(T('wfAfterCondition'))).toBeTruthy();
    const yes = screen
      .getByRole('heading', { name: T('wfBranchYes') })
      .closest('div') as HTMLElement;
    fireEvent.click(
      within(yes).getByRole('button', { name: `+ ${T('wfAddAgent')}` }),
    );
    const second = await screen.findByRole('listitem', {
      name: `${T('wfStepAgent')} agent-2`,
    });
    fireEvent.change(within(second).getByLabelText(T('wfAgent')), {
      target: { value: 'ag1' },
    });
    fireEvent.change(within(second).getByLabelText(T('wfTaskTitle')), {
      target: { value: 'Resumir' },
    });
    fireEvent.change(within(second).getByLabelText(T('wfCriteria')), {
      target: { value: 'Resumo' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('wfPublishFirst') }));
    await waitFor(() => expect(created).toEqual(['w1']));
    const payload = sent as unknown as {
      name: string;
      definition: WorkflowDefinition;
    };
    expect(payload.name).toBe('Cotação');
    expect(validateWorkflowDefinition(payload.definition).ok).toBe(true);
    expect(payload.definition.nodes.map((n) => n.id)).toEqual([
      'agent-1',
      'condition-1',
      'agent-2',
    ]);
  });

  it('A6: mostra a versão ativa, dispara e exibe a linha do tempo com entrada, saída e estado; reexecuta um passo', async () => {
    const started: string[] = [];
    const retried: string[] = [];
    const steps = [
      step({
        id: 's1',
        nodeId: 'agent-1',
        input: { urgente: true },
        output: { summary: 'Três preços' },
      }),
      step({
        id: 's2',
        nodeId: 'agent-2',
        seq: 2,
        status: 'failed',
        input: { result: true },
        errorCode: 'agent_task_canceled',
      }),
    ];
    const wf = fakeWorkflowApi({
      workflow: async () => ({
        workflow: { id: 'w1', name: 'Cotação', triggerKind: 'manual' } as never,
        version: { id: 'v2', version: 2, definition, createdAt: ISO },
      }),
      workflowRuns: async () => [run()],
      workflowRun: async () => ({ run: run(), steps }),
      startWorkflowRun: async (_o, id) => {
        started.push(id);
        return run({ id: 'r2', status: 'running' });
      },
      retryWorkflowStep: async (_o, runId, stepId) => {
        retried.push(`${runId}:${stepId}`);
        return run({ status: 'running' });
      },
    });
    render(
      <Harness shell={false}>
        <WorkflowEditorView
          api={api(wf)}
          orgId="o1"
          workflowId="w1"
          isOwner
          onBack={() => {}}
          onCreated={() => {}}
        />
      </Harness>,
    );
    expect(
      await screen.findByText(T('wfActiveVersion', { version: 2 })),
    ).toBeTruthy();
    const timeline = await screen.findByRole('list', {
      name: T('wfTimelineLabel'),
    });
    const rows = within(timeline).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText('Pesquisar')).toBeTruthy();
    expect(
      within(rows[0] as HTMLElement).getByText(T('wfStatus_succeeded')),
    ).toBeTruthy();
    expect(
      within(rows[0] as HTMLElement).getByText(/"urgente": true/),
    ).toBeTruthy();
    expect(
      within(rows[0] as HTMLElement).getByText(/Três preços/),
    ).toBeTruthy();
    expect(
      within(rows[1] as HTMLElement).getByText(
        T('wfError', { code: 'agent_task_canceled' }),
      ),
    ).toBeTruthy();
    fireEvent.click(
      within(rows[1] as HTMLElement).getByRole('button', {
        name: T('wfRetry'),
      }),
    );
    await waitFor(() => expect(retried).toEqual(['r1:s2']));
    fireEvent.click(screen.getByRole('button', { name: T('wfRunNow') }));
    await waitFor(() => expect(started).toEqual(['w1']));
  });

  it('A3/A6: definição que a lista não representa abre só para leitura', async () => {
    const joined: WorkflowDefinition = {
      ...definition,
      nodes: [
        ...definition.nodes,
        { id: 'w', type: 'wait', mode: 'duration', seconds: 60 },
      ],
      edges: [
        ...definition.edges,
        { from: 'condition-1', to: 'w', branch: 'false' },
        { from: 'w', to: 'agent-2' },
      ],
    };
    const wf = fakeWorkflowApi({
      workflow: async () => ({
        workflow: { id: 'w1', name: 'Canvas', triggerKind: 'manual' } as never,
        version: { id: 'v1', version: 1, definition: joined, createdAt: ISO },
      }),
    });
    render(
      <Harness shell={false}>
        <WorkflowEditorView
          api={api(wf)}
          orgId="o1"
          workflowId="w1"
          isOwner
          onBack={() => {}}
          onCreated={() => {}}
        />
      </Harness>,
    );
    expect(await screen.findByText(T('wfReadOnly'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: T('wfPublish') })).toBeNull();
  });

  it('A7: rotinas aparecem como workflows de um passo, com link para a rotina', async () => {
    const opened: string[] = [];
    const routine = {
      id: 'rt1',
      name: 'Resumo diário',
      scheduleKind: 'cron',
      cronExpression: '0 9 * * *',
      taskTitle: 'Resumir o dia',
    } as RoutineDTO;
    render(
      <Harness shell={false}>
        <WorkflowsView
          api={api(fakeWorkflowApi(), { routines: async () => [routine] })}
          orgId="o1"
          isOwner
          onOpen={() => {}}
          onOpenRoutine={(id) => opened.push(id)}
        />
      </Harness>,
    );
    const list = await screen.findByRole('list', {
      name: T('wfRoutinesLabel'),
    });
    expect(
      within(list).getByText(T('wfRoutineStep', { title: 'Resumir o dia' })),
    ).toBeTruthy();
    fireEvent.click(within(list).getByRole('button'));
    expect(opened).toEqual(['rt1']);
  });

  it('A8: o editor usa uma coluna e nenhuma largura fixa acima de 375 px', () => {
    const css = readFileSync(
      new URL('../workflows.css', import.meta.url),
      'utf8',
    );
    for (const block of ['.ay-wf-page', '.ay-wf-steps', '.ay-wf-step,']) {
      const start = css.indexOf(block);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(css.slice(start, css.indexOf('}', start))).toContain(
        'flex-direction: column',
      );
    }
    const fixed = [...css.matchAll(/(?<!max-)width:\s*(\d+)px/g)].map((m) =>
      Number(m[1]),
    );
    expect(fixed.filter((px) => px > 375)).toEqual([]);
  });
  it('GUI-53 A7: ensaia com dados de exemplo, marca a execução e mostra o que teria acontecido', async () => {
    const started: unknown[] = [];
    const definition: WorkflowDefinition = {
      version: 1,
      trigger: { kind: 'manual' },
      start: 'm',
      nodes: [
        {
          id: 'm',
          type: 'message',
          channel: 'whatsapp',
          to: '5531999990000',
          text: 'Oi',
        },
      ],
      edges: [],
    };
    const wf = fakeWorkflowApi({
      workflow: async () => ({
        workflow: { id: 'w1', name: 'Aviso', triggerKind: 'manual' } as never,
        version: { id: 'v1', version: 1, definition, createdAt: ISO },
      }),
      workflowRuns: async () => [run({ id: 'r9', rehearsal: true })],
      workflowRun: async () => ({
        run: run({ id: 'r9', rehearsal: true }),
        steps: [],
      }),
      startWorkflowRun: async (_o, id, input, options) => {
        started.push({ id, input, options });
        return run({ id: 'r9', rehearsal: true, status: 'running' });
      },
      rehearsalReport: async () => [
        {
          id: 'w1',
          source: 'workflow_node',
          tool: 'message:whatsapp',
          summary: 'Enviaria no WhatsApp para 5531999990000: Oi',
          taskId: null,
          agentId: null,
          createdAt: ISO,
        },
      ],
    });
    render(
      <Harness shell={false}>
        <WorkflowEditorView
          api={api(wf)}
          orgId="o1"
          workflowId="w1"
          isOwner
          onBack={() => {}}
          onCreated={() => {}}
        />
      </Harness>,
    );
    const report = await screen.findByRole('region', {
      name: T('wfRehearsalReportLabel'),
    });
    expect(
      await within(report).findByText(
        'Enviaria no WhatsApp para 5531999990000: Oi',
      ),
    ).toBeTruthy();
    expect(screen.getAllByText(T('wfRehearsalTag')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: T('wfRehearse') }));
    const form = screen.getByRole('form', { name: T('wfRehearsalTitle') });
    const field = within(form).getByLabelText(T('wfRehearsalPayload'));
    fireEvent.change(field, { target: { value: '[1]' } });
    fireEvent.click(
      within(form).getByRole('button', { name: T('wfRehearsalStart') }),
    );
    expect(
      await within(form).findByText(T('wfRehearsalPayloadInvalid')),
    ).toBeTruthy();
    expect(started).toEqual([]);
    fireEvent.change(field, { target: { value: '{"nome": "Ana"}' } });
    fireEvent.click(
      within(form).getByRole('button', { name: T('wfRehearsalStart') }),
    );
    await waitFor(() =>
      expect(started).toEqual([
        { id: 'w1', input: { nome: 'Ana' }, options: { rehearsal: true } },
      ]),
    );
  });
});
