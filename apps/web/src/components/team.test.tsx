import { describe, expect, it } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { emptyChannelState } from '../chat/reducer';
import i18n from '../i18n';
import { agentFixture, channelFixture } from '../team/fixtures';
import { AgentForm } from './AgentForm';
import { ChannelSettings } from './ChannelSettings';
import { MessageList } from './MessageList';

const render = (el: React.ReactElement) =>
  renderToString(<I18nextProvider i18n={i18n}>{el}</I18nextProvider>);
const noop = async () => {};

describe('A1: formulário de agente', () => {
  const props = { onSubmit: noop, onClose: () => {} };
  it('criar: campos, modelo e esforço; sem "Apagar"', () => {
    const html = render(<AgentForm {...props} />);
    expect(html).toContain(i18n.t('agentHandle'));
    expect(html).toContain('claude-sonnet-5-5');
    expect(html).toContain(i18n.t('modelDefault'));
    expect(html).not.toContain(i18n.t('agentDelete'));
  });
  it('editar agente comum mostra "Apagar"', () => {
    const html = render(
      <AgentForm {...props} agent={agentFixture()} onDelete={noop} />,
    );
    expect(html).toContain(`>${i18n.t('agentDelete')}<`);
  });
  it('bot do workspace tem selo e NÃO tem "Apagar"', () => {
    const html = render(
      <AgentForm
        {...props}
        agent={agentFixture({ role: 'workspace_bot' })}
        onDelete={noop}
      />,
    );
    expect(html).toContain(i18n.t('workspaceBot'));
    expect(html).not.toContain(`>${i18n.t('agentDelete')}<`);
  });
  it('409 no handle mostra "handle em uso"', () => {
    const html = render(<AgentForm {...props} serverError="handle_taken" />);
    expect(html).toContain(i18n.t('errHandleTaken'));
  });
  it('409 ao apagar: agente ocupado', () => {
    const html = render(
      <AgentForm
        {...props}
        agent={agentFixture()}
        onDelete={noop}
        serverError="agent_busy"
      />,
    );
    expect(html).toContain(i18n.t('errAgentBusy'));
  });
});

describe('A2: painel do canal', () => {
  const a1 = agentFixture();
  const a2 = agentFixture({ id: 'a2', handle: 'outro', name: 'Outro' });
  const props = {
    channel: channelFixture({ chiefAgentId: 'a1', agentsAlwaysReply: true }),
    people: [{ id: 'm1', name: 'Ana' }],
    memberAgents: [a1],
    allAgents: [a1, a2],
    onPatch: noop,
    onAddAgent: noop,
    onRemoveAgent: noop,
    onClose: () => {},
  };
  it('seletor de chefe lista só membros + "Bot do workspace"', () => {
    const html = render(<ChannelSettings {...props} />);
    const select = html.slice(html.indexOf('data-testid="chief"'));
    expect(select).toContain('Bolt');
    expect(select).toContain(i18n.t('chiefDefault'));
    expect(select.slice(0, select.indexOf('</select>'))).not.toContain('Outro');
  });
  it('agente fora do canal aparece para adicionar', () => {
    const html = render(<ChannelSettings {...props} />);
    expect(html).toContain('Outro');
    expect(html).toContain(i18n.t('addAgent'));
  });
  it('a chave "respondem sempre" reflete o canal', () => {
    expect(render(<ChannelSettings {...props} />)).toContain(
      'aria-checked="true"',
    );
  });
});

describe('A4: mensagem system', () => {
  it('é centralizada e discreta, sem avatar', () => {
    const html = render(
      <MessageList
        state={{
          ...emptyChannelState,
          messages: [
            {
              id: 'm1',
              channelId: 'c1',
              body: 'Limite de repasses atingido',
              hop: 0,
              createdAt: '2026-01-01T10:00:00.000Z',
              clientId: null,
              author: { kind: 'system' },
              runId: null,
              status: 'sent',
            },
          ],
        }}
        agents={[]}
        lang="pt-BR"
        onRetry={() => {}}
        onNearTop={async () => false}
        onDecide={() => {}}
        onAnswer={() => {}}
      />,
    );
    expect(html).toContain('ay-system');
    expect(html).toContain('Limite de repasses atingido');
    expect(html).not.toContain('ay-gutter');
  });
});
