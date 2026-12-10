import { describe, expect, it } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { emptyChannelState } from '../chat/reducer';
import i18n from '../i18n';
import { agentFixture, channelFixture } from '../team/fixtures';
import { AgentConfigForm } from './AgentConfigForm';
import { ChannelSettings } from './ChannelSettings';
import { MessageList } from './MessageList';

const render = (el: React.ReactElement) =>
  renderToString(<I18nextProvider i18n={i18n}>{el}</I18nextProvider>);
const noop = async () => {};

describe('A1: configuração do agente (aba Configurar)', () => {
  const props = {
    agent: agentFixture(),
    onSubmit: noop,
    onEditAvatar: () => {},
    onRequestDelete: () => {},
  };
  it('campos, modelo e esforço; botão de editar avatar', () => {
    const html = render(<AgentConfigForm {...props} />);
    expect(html).toContain(i18n.t('agentHandle'));
    expect(html).toContain('claude-sonnet-5-5');
    expect(html).toContain(i18n.t('modelDefault'));
    expect(html).toContain(i18n.t('agentAvatarEdit'));
    expect(html).toContain(i18n.t('agentSave'));
    expect(html).toContain(i18n.t('agentDiscard'));
  });
  it('agente comum tem a zona de perigo com "Apagar"', () => {
    const html = render(<AgentConfigForm {...props} />);
    expect(html).toContain('ay-danger-zone');
    expect(html).toContain(i18n.t('agentDangerButton', { name: 'Bolt' }));
  });
  it('bot do workspace NÃO tem zona de perigo', () => {
    const html = render(
      <AgentConfigForm
        {...props}
        agent={agentFixture({ role: 'workspace_bot' })}
      />,
    );
    expect(html).not.toContain('ay-danger-zone');
  });
  it('modo YOLO: controle de troca, texto e aviso quando ligado', () => {
    const off = render(<AgentConfigForm {...props} />);
    expect(off).toContain(i18n.t('yoloTitle'));
    expect(off).toContain('role="switch"');
    expect(off).not.toContain(i18n.t('yoloWarning'));
    const on = render(
      <AgentConfigForm {...props} agent={agentFixture({ yolo: true })} />,
    );
    expect(on).toContain(i18n.t('yoloWarning'));
  });
  it('409 no handle mostra "handle em uso"', () => {
    const html = render(
      <AgentConfigForm {...props} serverError="handle_taken" />,
    );
    expect(html).toContain(i18n.t('errHandleTaken'));
  });
  it('409 ao apagar: agente ocupado', () => {
    const html = render(
      <AgentConfigForm {...props} serverError="agent_busy" />,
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

describe('P3: painel — pessoas e tópico', () => {
  const base = {
    channel: channelFixture({ topic: 'Novo tópico' }),
    people: [{ id: 'u1', name: 'Ana' }],
    orgPeople: [
      { id: 'u1', name: 'Ana' },
      { id: 'u2', name: 'Bia' },
    ],
    memberAgents: [],
    allAgents: [],
    onPatch: noop,
    onAddAgent: noop,
    onRemoveAgent: noop,
    onAddPerson: noop,
    onRemovePerson: noop,
    onClose: () => {},
  };
  it('mostra o tópico externo atual e pessoas para adicionar/remover', () => {
    const html = render(<ChannelSettings {...base} />);
    expect(html).toContain('value="Novo tópico"');
    expect(html).toContain(i18n.t('removePerson'));
    expect(html).toContain('Bia');
    expect(html).toContain(i18n.t('addPerson'));
  });
});

describe('P3: selos no MessageList', () => {
  const run = (reason: 'chief' | 'handoff', triggerMessageId: string) => ({
    id: 'r1',
    agentId: 'a1',
    channelId: 'c1',
    triggerMessageId,
    status: 'running' as const,
    errorCode: null,
    reason,
    delta: '',
  });
  const msg = (over: object) => ({
    id: 'm1',
    channelId: 'c1',
    body: 'oi',
    hop: 0,
    createdAt: '2026-01-01T10:00:00.000Z',
    clientId: null,
    author: { kind: 'member' as const, id: 'u1', name: 'Gui' },
    runId: null,
    status: 'sent' as const,
    ...over,
  });
  const list = (state: Parameters<typeof MessageList>[0]['state']) =>
    render(
      <MessageList
        state={state}
        agents={[{ id: 'a1', name: 'Bolt', handle: 'bolt', avatar: null }]}
        lang="pt-BR"
        onRetry={() => {}}
        onNearTop={async () => false}
        onDecide={() => {}}
        onAnswer={() => {}}
      />,
    );
  it('"como chefe"', () => {
    const html = list({
      ...emptyChannelState,
      messages: [msg({})],
      runs: { r1: { ...run('chief', 'm1'), delta: 'x' } } as never,
    });
    expect(html).toContain('data-badge="chief"');
    expect(html).toContain(i18n.t('badgeChief'));
  });
  it('"chamado por @x"', () => {
    const html = list({
      ...emptyChannelState,
      messages: [
        msg({
          author: {
            kind: 'agent',
            id: 'a2',
            name: 'Yardie',
            handle: 'yardie',
            avatar: null,
          },
        }),
      ],
      runs: { r1: { ...run('handoff', 'm1'), delta: 'x' } } as never,
    });
    expect(html).toContain('data-badge="handoff"');
    expect(html).toContain(i18n.t('badgeCalledBy', { handle: 'yardie' }));
  });
});
