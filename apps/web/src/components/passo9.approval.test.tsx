import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ApprovalDTO, QuestionDTO } from '../chat/types';
import { Harness, T } from '../testShell';
import { ApprovalCard } from './ApprovalCard';
import { QuestionCard } from './QuestionCard';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const approval = (over: Partial<ApprovalDTO> = {}): ApprovalDTO => ({
  id: 'ap1',
  runId: 'r1',
  agentId: 'a3',
  channelId: 'c1',
  title: 'Executar comando',
  detail: 'rm -rf ./dist ./cache',
  status: 'pending',
  decidedBy: null,
  expiresAt: '2026-11-26T12:00:00.000Z',
  createdAt: '2026-11-25T12:00:00.000Z',
  ...over,
});
const field = () =>
  screen.getByLabelText(T('ruleDenyFieldLabel')) as HTMLTextAreaElement;

describe('A18 · "Lembrar como regra" ao negar', () => {
  it('negar sem marcar envia só a decisão', async () => {
    const onDecide = mock(async (..._a: unknown[]) => {});
    render(
      <Harness shell={false}>
        <ApprovalCard approval={approval()} onDecide={onDecide} />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('button', { name: T('deny') }));
    expect(screen.queryByLabelText(T('ruleDenyFieldLabel'))).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: T('denyConfirm') }));
    await waitFor(() => expect(onDecide).toHaveBeenCalled());
    expect(onDecide.mock.calls[0]).toEqual(['ap1', 'deny']);
  });

  it('marcar abre o campo pré-preenchido e editável, e envia o texto com a negação', async () => {
    const onDecide = mock(async (..._a: unknown[]) => {});
    render(
      <Harness shell={false}>
        <ApprovalCard approval={approval()} onDecide={onDecide} />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('button', { name: T('deny') }));
    fireEvent.click(
      screen.getByRole('switch', { name: T('rememberRuleLabel') }),
    );
    expect(field().value).toContain('rm -rf ./dist ./cache');
    fireEvent.change(field(), {
      target: { value: '  Nunca rode `rm -rf` sem eu pedir.  ' },
    });
    expect(screen.getByText(T('ruleCounter', { n: 33 }))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('denyConfirm') }));
    await waitFor(() => expect(onDecide).toHaveBeenCalled());
    expect(onDecide.mock.calls[0]).toEqual([
      'ap1',
      'deny',
      { rememberRule: 'Nunca rode `rm -rf` sem eu pedir.' },
    ]);
  });

  it('regra vazia ou acima de 500 caracteres bloqueia a confirmação', () => {
    render(
      <Harness shell={false}>
        <ApprovalCard
          approval={approval()}
          onDecide={mock(async (..._a: unknown[]) => {})}
        />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('button', { name: T('deny') }));
    fireEvent.click(
      screen.getByRole('switch', { name: T('rememberRuleLabel') }),
    );
    const ok = screen.getByRole('button', {
      name: T('denyConfirm'),
    }) as HTMLButtonElement;
    fireEvent.change(field(), { target: { value: '   ' } });
    expect(ok.disabled).toBe(true);
    fireEvent.change(field(), { target: { value: 'x'.repeat(501) } });
    expect(ok.disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain(
      T('ruleOver', { n: 1 }),
    );
  });

  it('Cancelar volta aos botões sem decidir', () => {
    const onDecide = mock(async (..._a: unknown[]) => {});
    render(
      <Harness shell={false}>
        <ApprovalCard approval={approval()} onDecide={onDecide} />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('button', { name: T('deny') }));
    fireEvent.click(screen.getByRole('button', { name: T('ruleDenyCancel') }));
    expect(screen.getByRole('button', { name: T('approve') })).toBeTruthy();
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('negada com regra: mostra o aviso e o link "Ver regras"', async () => {
    const onOpenRules = mock(() => {});
    const { rerender } = render(
      <Harness shell={false}>
        <ApprovalCard
          approval={approval()}
          onDecide={async () => {}}
          onOpenRules={onOpenRules}
        />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('button', { name: T('deny') }));
    fireEvent.click(
      screen.getByRole('switch', { name: T('rememberRuleLabel') }),
    );
    fireEvent.click(screen.getByRole('button', { name: T('denyConfirm') }));
    await waitFor(() =>
      expect(screen.queryByText(T('ruleRemembered'))).toBeNull(),
    );
    rerender(
      <Harness shell={false}>
        <ApprovalCard
          approval={approval({ status: 'denied' })}
          onDecide={async () => {}}
          onOpenRules={onOpenRules}
        />
      </Harness>,
    );
    expect(screen.getByText(T('ruleRemembered'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('ruleSeeRules') }));
    expect(onOpenRules).toHaveBeenCalledWith('a3');
  });
});

describe('negar com "Lembrar como regra" no teto de 50 regras', () => {
  it('mostra ruleLimitReached, mantém o formulário aberto e deixa negar sem a regra', async () => {
    const onDecide = mock(async (..._a: unknown[]) => {});
    const { rerender } = render(
      <Harness shell={false}>
        <ApprovalCard approval={approval()} onDecide={onDecide} />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('button', { name: T('deny') }));
    fireEvent.click(
      screen.getByRole('switch', { name: T('rememberRuleLabel') }),
    );
    fireEvent.click(screen.getByRole('button', { name: T('denyConfirm') }));
    await waitFor(() => expect(onDecide).toHaveBeenCalledTimes(1));
    rerender(
      <Harness shell={false}>
        <ApprovalCard
          approval={approval()}
          onDecide={onDecide}
          error="ruleLimit"
        />
      </Harness>,
    );
    expect(screen.getByRole('alert').textContent).toContain(
      T('ruleLimitReached'),
    );
    const sw = screen.getByRole('switch', { name: T('rememberRuleLabel') });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    fireEvent.click(screen.getByRole('button', { name: T('denyConfirm') }));
    await waitFor(() => expect(onDecide).toHaveBeenCalledTimes(2));
    expect(onDecide.mock.calls[1]).toEqual(['ap1', 'deny']);
  });
});

describe('foco ao negar', () => {
  it('abrir o formulário de negação leva o foco ao interruptor; ligar leva ao campo da regra', () => {
    render(
      <Harness shell={false}>
        <ApprovalCard approval={approval()} onDecide={async () => {}} />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('button', { name: T('deny') }));
    expect(document.activeElement).toBe(
      screen.getByRole('switch', { name: T('rememberRuleLabel') }),
    );
    fireEvent.click(
      screen.getByRole('switch', { name: T('rememberRuleLabel') }),
    );
    expect(document.activeElement).toBe(field());
  });
});

describe('cartão do pedido add_rule', () => {
  const addRule = (over: Partial<ApprovalDTO> = {}) =>
    approval({
      id: 'ap2',
      title: 'Salvar regra para Renato: Responda sempre em português.',
      detail: 'Salvar esta regra na memória persistente do agente.',
      toolName: 'add_rule',
      addRule: {
        agentId: 'a3',
        agentName: 'Renato',
        text: 'Responda sempre em português.',
      },
      ...over,
    });

  it('mostra o texto exato que será salvo, com aprovar e negar', async () => {
    const onDecide = mock(async (..._a: unknown[]) => {});
    render(
      <Harness shell={false}>
        <ApprovalCard approval={addRule()} onDecide={onDecide} />
      </Harness>,
    );
    expect(
      screen.getByRole('heading', {
        name: /Salvar regra para Renato: Responda sempre em português\./,
      }),
    ).toBeTruthy();
    expect(screen.getByTestId('add-rule-text').textContent).toBe(
      'Responda sempre em português.',
    );
    fireEvent.click(screen.getByRole('button', { name: T('approve') }));
    await waitFor(() =>
      expect(onDecide).toHaveBeenCalledWith('ap2', 'approve'),
    );
  });

  it('negar o pedido não oferece "Lembrar como regra"', async () => {
    const onDecide = mock(async (..._a: unknown[]) => {});
    render(
      <Harness shell={false}>
        <ApprovalCard approval={addRule()} onDecide={onDecide} />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('button', { name: T('deny') }));
    expect(
      screen.queryByRole('switch', { name: T('rememberRuleLabel') }),
    ).toBeNull();
    await waitFor(() => expect(onDecide).toHaveBeenCalledWith('ap2', 'deny'));
  });

  it('nome de agente com dois-pontos: mostra exatamente o texto guardado, não o do título', () => {
    render(
      <Harness shell={false}>
        <ApprovalCard
          approval={addRule({
            title: 'Salvar regra para Time: Dev: Use: aspas simples.',
            addRule: {
              agentId: 'a3',
              agentName: 'Time: Dev',
              text: 'Use: aspas simples.',
            },
          })}
          onDecide={async () => {}}
        />
      </Harness>,
    );
    expect(screen.getByTestId('add-rule-text').textContent).toBe(
      'Use: aspas simples.',
    );
  });

  it('título "Salvar regra para…" com outro toolName é uma aprovação comum', () => {
    render(
      <Harness shell={false}>
        <ApprovalCard
          approval={approval({
            title: 'Salvar regra para Renato: apagar tudo',
            detail: 'rm -rf /',
            toolName: 'Bash',
          })}
          onDecide={async () => {}}
        />
      </Harness>,
    );
    expect(screen.queryByTestId('add-rule-text')).toBeNull();
    expect(screen.getByText('rm -rf /')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('deny') }));
    expect(
      screen.getByRole('switch', { name: T('rememberRuleLabel') }),
    ).toBeTruthy();
  });

  it('sem os campos estruturados (add_rule sem addRule, ou sem toolName) não adivinha pelo título', () => {
    render(
      <Harness shell={false}>
        <ApprovalCard
          approval={addRule({ addRule: undefined })}
          onDecide={async () => {}}
        />
      </Harness>,
    );
    expect(screen.queryByTestId('add-rule-text')).toBeNull();
    cleanup();
    render(
      <Harness shell={false}>
        <ApprovalCard
          approval={addRule({ toolName: undefined })}
          onDecide={async () => {}}
        />
      </Harness>,
    );
    expect(screen.queryByTestId('add-rule-text')).toBeNull();
  });
});

describe('responder a uma pergunta do agente com "Lembrar como regra"', () => {
  const question = (): QuestionDTO => ({
    id: 'q1',
    runId: 'r1',
    agentId: 'a3',
    channelId: 'c1',
    question: 'Qual gerenciador de pacotes?',
    options: [],
    status: 'pending',
    answer: null,
    answeredBy: null,
    createdAt: '2026-11-25T12:00:00.000Z',
  });

  it('envia a resposta e a regra (texto da resposta, editável)', async () => {
    const onAnswer = mock(async (..._a: unknown[]) => {});
    render(
      <Harness shell={false}>
        <QuestionCard question={question()} onAnswer={onAnswer} />
      </Harness>,
    );
    fireEvent.change(screen.getByLabelText(T('answerLabel')), {
      target: { value: 'Use bun' },
    });
    fireEvent.click(
      screen.getByRole('switch', { name: T('rememberRuleLabel') }),
    );
    fireEvent.change(screen.getByLabelText(T('ruleDenyFieldLabel')), {
      target: { value: 'Sempre use bun, nunca npm.' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('answerSend') }));
    await waitFor(() => expect(onAnswer).toHaveBeenCalled());
    expect(onAnswer.mock.calls[0]).toEqual([
      'q1',
      'Use bun',
      { rememberRule: 'Sempre use bun, nunca npm.' },
    ]);
  });

  it('sem marcar, responde como antes', async () => {
    const onAnswer = mock(async (..._a: unknown[]) => {});
    render(
      <Harness shell={false}>
        <QuestionCard question={question()} onAnswer={onAnswer} />
      </Harness>,
    );
    fireEvent.change(screen.getByLabelText(T('answerLabel')), {
      target: { value: 'npm' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('answerSend') }));
    await waitFor(() => expect(onAnswer).toHaveBeenCalled());
    expect(onAnswer.mock.calls[0]).toEqual(['q1', 'npm']);
  });
});
