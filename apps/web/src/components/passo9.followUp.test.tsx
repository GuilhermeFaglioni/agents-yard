import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi, TaskInput } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { AgentDTO, MessageDTO } from '../chat/types';
import { taskFixture } from '../tasks/fixtures';
import { Harness, T } from '../testShell';
import { AgentFollowUpSection } from './AgentFollowUpSection';
import { CheckupCard } from './CheckupCard';
import { FollowUpPicker, type FollowUpValue } from './FollowUpPicker';
import { TaskForm } from './TaskForm';
import { TaskActivityView } from './TaskPanel';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('FollowUpPicker', () => {
  const mount = (value: FollowUpValue, over = {}) => {
    const onChange = mock((_v: FollowUpValue) => {});
    render(
      <Harness shell={false}>
        <FollowUpPicker
          label="Acompanhamento"
          value={value}
          onChange={onChange}
          {...over}
        />
      </Harness>,
    );
    return onChange;
  };
  const radio = (k: string) =>
    screen.getByRole('radio', { name: T(`followUp_${k}`) }) as HTMLInputElement;

  it('três modos; o intervalo só aparece em check-ups (5/15/30/60)', () => {
    mount({ mode: 'live', interval: 15 });
    expect(
      screen.getByRole('radiogroup', { name: 'Acompanhamento' }),
    ).toBeTruthy();
    expect(radio('live').checked).toBe(true);
    expect(screen.queryByLabelText(T('followUpEvery'))).toBeNull();
    cleanup();
    mount({ mode: 'checkups', interval: 30 });
    const sel = screen.getByLabelText(T('followUpEvery')) as HTMLSelectElement;
    expect(sel.value).toBe('30');
    expect([...sel.options].map((o) => o.value)).toEqual([
      '5',
      '15',
      '30',
      '60',
    ]);
  });

  it('trocar de modo preserva o intervalo; trocar intervalo emite o par', () => {
    const onChange = mount({ mode: 'live', interval: 30 });
    fireEvent.click(radio('checkups'));
    expect(onChange).toHaveBeenLastCalledWith({
      mode: 'checkups',
      interval: 30,
    });
    cleanup();
    const again = mount({ mode: 'checkups', interval: 15 });
    fireEvent.change(screen.getByLabelText(T('followUpEvery')), {
      target: { value: '60' },
    });
    expect(again).toHaveBeenLastCalledWith({ mode: 'checkups', interval: 60 });
  });

  it('"Padrão do responsável" só existe quando permitido', () => {
    mount({ mode: 'default', interval: 15 }, { allowDefault: true });
    expect(radio('default').checked).toBe(true);
    cleanup();
    mount({ mode: 'live', interval: 15 });
    expect(
      screen.queryByRole('radio', { name: T('followUp_default') }),
    ).toBeNull();
  });

  it('desabilitado não emite', () => {
    const onChange = mount({ mode: 'live', interval: 15 }, { disabled: true });
    expect(radio('result_only').disabled).toBe(true);
    fireEvent.click(radio('result_only'));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('A19 · acompanhamento padrão do agente', () => {
  const mount = async (
    over: Partial<ChatApi> = {},
    agentOver: Partial<AgentDTO> = {},
    isOwner = true,
  ) => {
    const api = { ...createFakeChat().api, ...over } as ChatApi;
    const agent = {
      ...((await api.agents('o1')).find((a) => a.id === 'a3') as AgentDTO),
      ...agentOver,
    };
    render(
      <Harness shell={false}>
        <AgentFollowUpSection
          api={api}
          orgId="o1"
          agent={agent}
          isOwner={isOwner}
        />
      </Harness>,
    );
  };
  const radio = (k: string) =>
    screen.getByRole('radio', { name: T(`followUp_${k}`) }) as HTMLInputElement;

  it('sem campo do servidor mostra ao vivo / 15', async () => {
    await mount();
    expect(radio('live').checked).toBe(true);
  });

  it('dono escolhe check-ups e o padrão persiste via PATCH do agente', async () => {
    const updateAgent = mock(createFakeChat().api.updateAgent);
    await mount({ updateAgent } as Partial<ChatApi>);
    fireEvent.click(radio('checkups'));
    await waitFor(() => expect(updateAgent).toHaveBeenCalled());
    expect(updateAgent.mock.calls[0]?.slice(1)).toEqual([
      'a3',
      { defaultFollowUp: 'checkups', defaultFollowUpInterval: 15 },
    ]);
    expect(await screen.findByText(T('followUpSaved'))).toBeTruthy();
    fireEvent.change(screen.getByLabelText(T('followUpEvery')), {
      target: { value: '5' },
    });
    await waitFor(() => expect(updateAgent.mock.calls.length).toBe(2));
    expect(updateAgent.mock.calls[1]?.[2]).toEqual({
      defaultFollowUp: 'checkups',
      defaultFollowUpInterval: 5,
    });
  });

  it('só resultado envia apenas o modo', async () => {
    const updateAgent = mock(createFakeChat().api.updateAgent);
    await mount({ updateAgent } as Partial<ChatApi>, {
      defaultFollowUp: 'checkups',
      defaultFollowUpInterval: 30,
    });
    expect(
      (screen.getByLabelText(T('followUpEvery')) as HTMLSelectElement).value,
    ).toBe('30');
    fireEvent.click(radio('result_only'));
    await waitFor(() => expect(updateAgent).toHaveBeenCalled());
    expect(updateAgent.mock.calls[0]?.[2]).toEqual({
      defaultFollowUp: 'result_only',
      defaultFollowUpInterval: 30,
    });
  });

  it('não-dono só lê', async () => {
    const updateAgent = mock(createFakeChat().api.updateAgent);
    await mount({ updateAgent } as Partial<ChatApi>, {}, false);
    expect(radio('live').disabled).toBe(true);
    fireEvent.click(radio('result_only'));
    expect(updateAgent).not.toHaveBeenCalled();
  });

  it('falha ao salvar avisa e volta ao valor salvo', async () => {
    await mount({
      updateAgent: async () => {
        throw new Error('x');
      },
    } as Partial<ChatApi>);
    fireEvent.click(radio('result_only'));
    expect(await screen.findByText(T('followUpSaveFailed'))).toBeTruthy();
    await waitFor(() => expect(radio('live').checked).toBe(true));
  });
});

describe('A19 · acompanhamento na tarefa', () => {
  const agents = [{ id: 'a1', handle: 'yardie', name: 'Yardie', avatar: null }];
  const mount = () => {
    const onSubmit = mock(async (_i: TaskInput) => {});
    render(
      <Harness shell={false}>
        <TaskForm agents={agents} onSubmit={onSubmit} onClose={() => {}} />
      </Harness>,
    );
    fireEvent.change(screen.getByLabelText(T('taskTitle')), {
      target: { value: 'Tarefa' },
    });
    fireEvent.change(screen.getByLabelText(T('taskCriterionN', { n: 1 })), {
      target: { value: 'ok' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('taskWizNext') }));
    fireEvent.click(screen.getByRole('button', { name: T('taskWizNext') }));
    return onSubmit;
  };
  const submit = () => {
    fireEvent.click(screen.getByRole('button', { name: T('taskWizNext') }));
    fireEvent.click(screen.getByRole('button', { name: T('taskCreate') }));
  };

  it('padrão: não envia followUp (vale o do responsável)', async () => {
    const onSubmit = mount();
    expect(
      (
        screen.getByRole('radio', {
          name: T('followUp_default'),
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    submit();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const input = onSubmit.mock.calls[0]?.[0] as TaskInput;
    expect('followUp' in input).toBe(false);
    expect('followUpInterval' in input).toBe(false);
  });

  it('check-ups de 30 min substitui o padrão do agente', async () => {
    const onSubmit = mount();
    fireEvent.click(
      screen.getByRole('radio', { name: T('followUp_checkups') }),
    );
    fireEvent.change(screen.getByLabelText(T('followUpEvery')), {
      target: { value: '30' },
    });
    submit();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      followUp: 'checkups',
      followUpInterval: 30,
    });
  });

  it('só resultado envia o modo sem intervalo', async () => {
    const onSubmit = mount();
    fireEvent.click(
      screen.getByRole('radio', { name: T('followUp_result_only') }),
    );
    submit();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const input = onSubmit.mock.calls[0]?.[0] as TaskInput;
    expect(input.followUp).toBe('result_only');
    expect('followUpInterval' in input).toBe(false);
  });

  it('a edição não muda o acompanhamento', () => {
    render(
      <Harness shell={false}>
        <TaskForm
          agents={agents}
          onSubmitEdit={async () => {}}
          onClose={() => {}}
        />
      </Harness>,
    );
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });
});

describe('modos de acompanhamento na atividade da tarefa', () => {
  const agentMsg: MessageDTO = {
    id: 'm1',
    channelId: 'c1',
    body: 'Lendo o repositório',
    hop: 0,
    createdAt: '2026-11-25T10:00:00.000Z',
    clientId: null,
    author: {
      kind: 'agent',
      id: 'a2',
      name: 'Revisor',
      handle: 'revisor',
      avatar: null,
    },
    runId: 'r1',
    taskId: 't1',
  };
  const checkup: MessageDTO = {
    ...agentMsg,
    id: 'm2',
    body: 'Check-up: 3 ferramentas usadas',
    author: { kind: 'system' },
    metadata: { checkup: true },
    createdAt: '2026-11-25T10:15:00.000Z',
  };
  const view = (task: ReturnType<typeof taskFixture>) =>
    render(
      <Harness shell={false}>
        <TaskActivityView
          events={[]}
          feed={{ t1: { messages: [agentMsg, checkup], runs: {} } }}
          taskId="t1"
          task={task}
          agentName={() => 'Revisor'}
        />
      </Harness>,
    );

  it('ao vivo: mostra o passo do agente e nenhum aviso de ocultação', () => {
    view(taskFixture({ followUp: 'live' }));
    expect(screen.getByText('Lendo o repositório')).toBeTruthy();
    expect(screen.queryByText(T('followUpHiddenNote'))).toBeNull();
  });

  it('check-ups: mostra o resumo do sistema, esconde o passo e explica', () => {
    view(taskFixture({ followUp: 'checkups', followUpInterval: 15 }));
    expect(screen.getByText(/Check-up: 3 ferramentas/)).toBeTruthy();
    expect(screen.queryByText('Lendo o repositório')).toBeNull();
    expect(screen.getByText(T('followUpHiddenNote'))).toBeTruthy();
  });

  it('só resultado: esconde passo e check-up, mas avisa que o detalhe está nas execuções', () => {
    view(taskFixture({ followUp: 'result_only' }));
    expect(screen.queryByText('Lendo o repositório')).toBeNull();
    expect(screen.queryByText(/Check-up: 3/)).toBeNull();
    expect(screen.getByText(T('followUpHiddenNote'))).toBeTruthy();
  });
});

describe('CheckupCard', () => {
  it('mostra o selo com o intervalo e o corpo em Markdown', () => {
    render(
      <Harness shell={false}>
        <CheckupCard
          message={{
            id: 'm2',
            channelId: 'c1',
            body: 'Usou **3** ferramentas',
            hop: 0,
            createdAt: '2026-11-25T10:15:00.000Z',
            clientId: null,
            author: { kind: 'system' },
            runId: null,
            metadata: { checkup: true },
          }}
          intervalMinutes={15}
        />
      </Harness>,
    );
    expect(screen.getByText(T('checkupBadge', { n: 15 }))).toBeTruthy();
    expect(screen.getByText('3').tagName).toBe('STRONG');
  });
});
