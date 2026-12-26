import { describe, expect, it } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import type { ApprovalDTO, QuestionDTO, StepDTO } from '../chat/types';
import i18n from '../i18n';
import { ApprovalCard } from './ApprovalCard';
import { QuestionCard } from './QuestionCard';
import { StepsList } from './StepsList';

const render = (el: React.ReactElement) =>
  renderToString(<I18nextProvider i18n={i18n}>{el}</I18nextProvider>);
const approval = (over: Partial<ApprovalDTO> = {}): ApprovalDTO => ({
  id: 'ap1',
  runId: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  title: 'Publicar o ramo',
  detail: 'git push origin fix',
  status: 'pending',
  decidedBy: null,
  expiresAt: '2026-01-02T10:00:00.000Z',
  createdAt: '2026-01-01T10:00:00.000Z',
  ...over,
});
const question = (over: Partial<QuestionDTO> = {}): QuestionDTO => ({
  id: 'q1',
  runId: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  question: 'Qual ramo uso?',
  options: ['main', 'dev'],
  status: 'pending',
  answer: null,
  answeredBy: null,
  createdAt: '2026-01-01T10:00:00.000Z',
  ...over,
});
const noop = () => {};

describe('passo 2: cartões', () => {
  it('A6: cartão de aprovação mostra Diretório, Motivo e Risco quando existem', () => {
    const html = render(
      <ApprovalCard
        approval={approval({
          directory: '/work/agent',
          reason: 'Comando fora do sandbox.',
          risk: 'high',
        })}
        onDecide={noop}
      />,
    );
    expect(html).toContain('Diretório');
    expect(html).toContain('/work/agent');
    expect(html).toContain('Motivo');
    expect(html).toContain('Comando fora do sandbox.');
    expect(html).toContain('Risco');
    expect(html).toContain('Alto');
  });

  it('A6: sem os campos novos, o cartão não mostra as linhas Diretório, Motivo e Risco', () => {
    const html = render(<ApprovalCard approval={approval()} onDecide={noop} />);
    expect(html).not.toContain('Diretório');
    expect(html).not.toContain('Motivo');
    expect(html).not.toContain('Risco');
  });

  it('A6: aprovação pendente tem título, detalhe e os dois botões', () => {
    const html = render(<ApprovalCard approval={approval()} onDecide={noop} />);
    expect(html).toContain('Publicar o ramo');
    expect(html).toContain('git push origin fix');
    expect(html).toContain(`>${i18n.t('approve')}<`);
    expect(html).toContain(`>${i18n.t('deny')}<`);
  });

  it('A6: decidida mostra o resultado e quem, sem botões', () => {
    const html = render(
      <ApprovalCard
        approval={approval({
          status: 'approved',
          decidedBy: { id: 'm2', name: 'Bia' },
        })}
        onDecide={noop}
      />,
    );
    expect(html).toContain('Bia');
    expect(html).toContain(i18n.t('approvalApproved'));
    expect(html).not.toContain(`>${i18n.t('deny')}<`);
  });

  it('A6: expirada mostra "expirou"', () => {
    const html = render(
      <ApprovalCard
        approval={approval({ status: 'expired' })}
        onDecide={noop}
      />,
    );
    expect(html).toContain('expirou');
  });

  it('A7: 403 aparece como mensagem no cartão', () => {
    const html = render(
      <ApprovalCard approval={approval()} error="forbidden" onDecide={noop} />,
    );
    expect(html).toContain('Você não pode decidir esta aprovação');
  });

  it('A6: pergunta com opções mostra os botões e o campo livre', () => {
    const html = render(<QuestionCard question={question()} onAnswer={noop} />);
    expect(html).toContain('Qual ramo uso?');
    expect(html).toContain('>main<');
    expect(html).toContain('>dev<');
    expect(html).toContain('<input');
  });

  it('A6: pergunta respondida mostra resposta e quem', () => {
    const html = render(
      <QuestionCard
        question={question({
          status: 'answered',
          answer: 'dev',
          answeredBy: { id: 'm2', name: 'Bia' },
        })}
        onAnswer={noop}
      />,
    );
    expect(html).toContain('dev');
    expect(html).toContain('Bia');
    expect(html).not.toContain('<input');
  });

  it('R3: passos — aberta enquanto roda, recolhida com "N passos" depois', () => {
    const steps: StepDTO[] = [
      {
        runId: 'r1',
        channelId: 'c1',
        seq: 1,
        kind: 'tool_call',
        toolUseId: null,
        name: 'Bash',
        summary: 'Bash: ls -la',
        ok: null,
        createdAt: '',
      },
      {
        runId: 'r1',
        channelId: 'c1',
        seq: 2,
        kind: 'tool_result',
        toolUseId: null,
        name: null,
        summary: 'total 8',
        ok: true,
        createdAt: '',
      },
    ];
    const running = render(<StepsList steps={steps} active />);
    expect(running).toContain('Bash: ls -la');
    expect(running).toMatch(/<details[^>]* open/);
    const done = render(<StepsList steps={steps} active={false} />);
    expect(done).not.toMatch(/<details[^>]* open/);
    expect(done).toContain('1 passo');
  });

  it('passo com falha mostra o ícone de falha, nunca o de sucesso', () => {
    const mk = (seq: number, kind: StepDTO['kind'], ok: boolean | null) => ({
      runId: 'r1',
      channelId: 'c1',
      seq,
      kind,
      toolUseId: 'u1',
      name: kind === 'tool_call' ? 'Bash' : null,
      summary: 'x',
      ok,
      createdAt: '',
    });
    const html = render(
      <StepsList
        steps={[mk(1, 'tool_call', null), mk(2, 'tool_result', false)]}
        active={false}
      />,
    );
    expect(html).toContain('class="bad"');
    expect(html).toContain('aria-label="falhou"');
    expect(html).not.toContain('aria-label="concluído"');
  });
});
