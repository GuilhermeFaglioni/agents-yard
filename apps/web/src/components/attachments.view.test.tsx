import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ReadyAttachment } from '../chat/attachments';
import { emptyChannelState } from '../chat/reducer';
import type { AttachmentDTO } from '../chat/types';
import { passo15 } from '../i18n/passo15';
import { Harness, T } from '../testShell';
import { Composer } from './Composer';
import { MessageList } from './MessageList';

// Passo 15 · 03 (docs/specs/passo-15/03-logo-e-anexos.md)
const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
const original = globalThis.createImageBitmap;
beforeEach(() => {
  globalThis.createImageBitmap = (async () => ({
    width: 10,
    height: 10,
    close() {},
  })) as unknown as typeof createImageBitmap;
});
afterEach(() => {
  cleanup();
  globalThis.createImageBitmap = original;
});
const png = (name = 'planta.png') =>
  new File(['x'], name, { type: 'image/png' });
const pdf = () =>
  new File(['%PDF-'], 'contrato.pdf', { type: 'application/pdf' });
let channel = 0;
const setup = () => {
  const onSend = mock((_body: string, _files: ReadyAttachment[]) => {});
  render(
    <Harness shell={false}>
      <Composer channelId={`c${++channel}`} agents={[]} onSend={onSend} />
    </Harness>,
  );
  return onSend;
};
const send = () =>
  screen.getByRole('button', { name: T('send') }) as HTMLButtonElement;
const pick = (files: File[]) =>
  fireEvent.change(screen.getByTestId('attach-input'), { target: { files } });

describe('compositor', () => {
  it('A10: escolher arquivos mostra as fichas e envia sem texto', async () => {
    const onSend = setup();
    expect(screen.getByRole('button', { name: T('attachAdd') })).toBeTruthy();
    expect(send().disabled).toBe(true);
    pick([png(), pdf()]);
    expect(await screen.findByText('planta.png')).toBeTruthy();
    expect(screen.getByText('contrato.pdf')).toBeTruthy();
    await waitFor(() => expect(send().disabled).toBe(false));
    fireEvent.click(send());
    expect(onSend.mock.calls[0]?.[0]).toBe('');
    expect(onSend.mock.calls[0]?.[1].map((a) => a.file.name)).toEqual([
      'planta.png',
      'contrato.pdf',
    ]);
    expect(screen.queryByText('planta.png')).toBeNull();
  });

  it('A10: remover tira a ficha', async () => {
    setup();
    pick([png()]);
    fireEvent.click(
      await screen.findByRole('button', {
        name: T('attachRemove', { name: 'planta.png' }),
      }),
    );
    expect(screen.queryByText('planta.png')).toBeNull();
    expect(send().disabled).toBe(true);
  });

  it('A10: colar e arrastar anexam; texto colado segue normal', async () => {
    setup();
    const area = screen.getByRole('combobox');
    fireEvent.paste(area, { clipboardData: { files: [png('colada.png')] } });
    expect(await screen.findByText('colada.png')).toBeTruthy();
    expect(fireEvent.paste(area, { clipboardData: { files: [] } })).toBe(true);
    const dataTransfer = { types: ['Files'], files: [pdf()] };
    fireEvent.dragOver(document.body, { dataTransfer });
    expect(screen.getByText(T('attachDrop'))).toBeTruthy();
    fireEvent.drop(document.body, { dataTransfer });
    expect(await screen.findByText('contrato.pdf')).toBeTruthy();
    expect(screen.queryByText(T('attachDrop'))).toBeNull();
  });

  it('A10: arquivo recusado explica o motivo na ficha e não vai no envio', async () => {
    const onSend = setup();
    pick([new File(['x'], 'v.mp4', { type: 'video/mp4' })]);
    expect((await screen.findByRole('alert')).textContent).toContain(
      T('attachErrorType'),
    );
    expect(send().disabled).toBe(true);
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'oi', selectionStart: 2 },
    });
    fireEvent.click(send());
    expect(onSend.mock.calls[0]).toEqual(['oi', []]);
  });
});

const message = (attachments: AttachmentDTO[], body = '') => ({
  ...emptyChannelState,
  messages: [
    {
      id: 'm1',
      channelId: 'c1',
      body,
      hop: 0,
      createdAt: '2026-01-01T10:00:00.000Z',
      clientId: null,
      author: { kind: 'member' as const, id: 'u1', name: 'Ana' },
      runId: null,
      status: 'sent' as const,
      attachments,
    },
  ],
});
const image: AttachmentDTO = {
  id: 'a1',
  name: 'planta.png',
  mediaType: 'image/png',
  size: 2048,
  width: 800,
  height: 400,
};
const list = (state: ReturnType<typeof message>) =>
  render(
    <Harness shell={false}>
      <MessageList
        orgId="o1"
        state={state}
        agents={[]}
        lang="pt-BR"
        onRetry={() => {}}
        onNearTop={async () => false}
        onDecide={() => {}}
        onAnswer={() => {}}
      />
    </Harness>,
  );

describe('mensagem', () => {
  it('A12: miniatura abre em modal com teclado e fecha com Esc; PDF abre em outra aba', async () => {
    list(
      message([
        image,
        {
          ...image,
          id: 'a2',
          name: 'contrato.pdf',
          mediaType: 'application/pdf',
          width: null,
          height: null,
        },
      ]),
    );
    const open = screen.getByRole('button', {
      name: T('attachOpen', { name: 'planta.png' }),
    });
    const thumb = open.querySelector('img');
    expect(thumb?.getAttribute('src')).toBe(
      '/api/orgs/o1/channels/c1/attachments/a1',
    );
    // dimensões conhecidas: a lista não pula quando a imagem carrega
    expect(thumb?.getAttribute('width')).toBe('800');
    const link = screen.getByRole('link', { name: /contrato\.pdf/ });
    expect(link.getAttribute('href')).toBe(
      '/api/orgs/o1/channels/c1/attachments/a2',
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(document.querySelector('.ay-bubble')).toBeNull();
    fireEvent.click(open);
    const dialog = await screen.findByRole('dialog', { name: 'planta.png' });
    expect(within(dialog).getByRole('img').getAttribute('alt')).toBe(
      'planta.png',
    );
    act(() => {
      fireEvent.keyDown(dialog, { key: 'Escape' });
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('A12: os textos existem nos dois idiomas', () => {
    expect(Object.keys(passo15['en-US']).sort()).toEqual(
      Object.keys(passo15['pt-BR']).sort(),
    );
  });
});
