import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { I18nextProvider } from 'react-i18next';
import { emptyChannelState } from '../chat/reducer';
import i18n from '../i18n';
import { MessageList } from './MessageList';

const { cleanup, render } = await import('@testing-library/react');
afterEach(cleanup);
const noop = () => {};

const msgs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `m${i}`,
    channelId: 'c1',
    body: `mensagem ${i}`,
    hop: 0,
    createdAt: '2026-01-01T10:00:00.000Z',
    clientId: null,
    author: { kind: 'system' as const },
    runId: null,
    taskId: null,
    status: 'sent' as const,
  }));

describe('MessageList: rolagem', () => {
  it('monta ancorada no fim da lista', () => {
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    const orig = Object.getOwnPropertyDescriptor(proto, 'scrollHeight');
    Object.defineProperty(proto, 'scrollHeight', {
      configurable: true,
      get: () => 5000,
    });
    try {
      const { container } = render(
        <I18nextProvider i18n={i18n}>
          <MessageList
            state={{ ...emptyChannelState, messages: msgs(30) }}
            agents={[]}
            lang="pt-BR"
            onRetry={noop}
            onNearTop={async () => false}
            onDecide={noop}
            onAnswer={noop}
          />
        </I18nextProvider>,
      );
      const el = container.querySelector('.ay-scroll') as HTMLElement;
      expect(el.scrollTop).toBe(5000);
    } finally {
      if (orig) Object.defineProperty(proto, 'scrollHeight', orig);
      else delete proto.scrollHeight;
    }
  });
});
