// O router carrega o canvas, e o React Flow guarda o `document` na carga: sem DOM, o Delete deixa de funcionar
// nos testes seguintes do mesmo processo.
import './testDom';
import { describe, expect, it } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { emptyChannelState } from './chat/reducer';
import { MessageList } from './components/MessageList';
import i18n from './i18n';
import { drawerInert } from './lib/drawer';
import { attemptSignIn } from './lib/login';
import { LoadError, NoChannels } from './router';

const render = (el: React.ReactElement) =>
  renderToString(<I18nextProvider i18n={i18n}>{el}</I18nextProvider>);

describe('telas', () => {
  it('NoChannels mostra a mensagem traduzida', () => {
    expect(render(<NoChannels />)).toContain(i18n.t('noChannels'));
  });

  it('errorComponent mostra loadError', () => {
    expect(render(<LoadError />)).toContain(i18n.t('loadError'));
  });

  it('login: erro de rede vira resultado "error" em vez de rejeitar', async () => {
    const boom = async () => {
      throw new Error('network');
    };
    expect(await attemptSignIn(boom, 'a@b.c', 'x')).toBe('error');
    expect(await attemptSignIn(async () => false, 'a@b.c', 'x')).toBe(
      'invalid',
    );
    expect(await attemptSignIn(async () => true, 'a@b.c', 'x')).toBe('ok');
  });

  it('gaveta: inert só no mobile com a gaveta fechada', () => {
    expect(drawerInert(true, false)).toBe(true);
    expect(drawerInert(true, true)).toBe(false);
    expect(drawerInert(false, false)).toBe(false);
  });
});

describe('lista de mensagens', () => {
  const base = {
    ...emptyChannelState,
    messages: [
      {
        id: 'm1',
        channelId: 'c1',
        body: 'Aviso',
        hop: 0,
        createdAt: '2026-01-01T10:00:00.000Z',
        clientId: null,
        author: { kind: 'system' as const },
        runId: null,
        status: 'sent' as const,
      },
    ],
  };
  const props = {
    agents: [],
    lang: 'pt-BR' as const,
    onRetry: () => {},
    onNearTop: async () => false,
    onDecide: () => {},
    onAnswer: () => {},
  };

  it('mensagem de sistema usa i18n e não tem balão de pessoa', () => {
    const html = render(<MessageList state={base} {...props} />);
    expect(html).toContain(i18n.t('system'));
    expect(html).not.toContain('ay-bubble');
    expect(html).not.toContain('ay-person');
  });

  it('delta em streaming fica fora do aria-live', () => {
    const state = {
      ...base,
      runs: {
        r1: {
          id: 'r1',
          agentId: 'a1',
          channelId: 'c1',
          triggerMessageId: 'm1',
          status: 'running' as const,
          errorCode: null,
          delta: 'escrevendo',
        },
      },
    };
    const html = render(<MessageList state={state} {...props} />);
    expect(html).toMatch(
      /<div[^>]*class="ay-text ay-text-md"[^>]*aria-live="off"|<div[^>]*aria-live="off"[^>]*class="ay-text ay-text-md"/,
    );
  });

  const withRun = (status: 'running' | 'failed', delta: string) => ({
    ...base,
    runs: {
      r1: {
        id: 'r1',
        agentId: 'a1',
        channelId: 'c1',
        triggerMessageId: 'm1',
        status,
        errorCode: 'timeout' as const,
        delta,
      },
    },
  });

  it('aria-label do avatar é traduzido', () => {
    const html = render(
      <MessageList state={withRun('running', '')} {...props} />,
    );
    expect(html).toContain(i18n.t('agentRunning'));
    expect(html).not.toContain('(running)');
  });

  it('failed com parcial mostra o erro em role=alert, fora de aria-live=off', () => {
    const html = render(
      <MessageList state={withRun('failed', 'meio')} {...props} />,
    );
    expect(html).toContain('meio');
    expect(html).toMatch(/role="alert"[^>]*>[^<]*A execução demorou demais\./);
    expect(html).not.toContain('aria-live="off"');
  });

  it('chat.css: padding do compositor não vale para .ay-msg no mobile', () => {
    const css = require('node:fs').readFileSync(
      `${import.meta.dir}/chat.css`,
      'utf8',
    );
    expect(css).not.toMatch(/\.ay-msg,\s*\.ay-comp-wrap/);
  });
});
