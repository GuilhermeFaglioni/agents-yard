import '../testDom';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from 'bun:test';
import { ApiError, type ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { createFakeScreenRealtime } from '../screen/fakeScreen';
import type { ScreenSessionDTO } from '../screen/types';
import { Harness, T } from '../testShell';
import { ScreenPanel } from './ScreenPanel';

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const NOW = Date.parse('2026-12-01T12:00:00.000Z');
const browser: ScreenSessionDTO = {
  kind: 'browser',
  sessionId: 's-b',
  controlledBy: null,
  helpRequested: null,
};
const desktop: ScreenSessionDTO = {
  kind: 'desktop',
  sessionId: 's-d',
  controlledBy: null,
  helpRequested: null,
  expiresAt: new Date(NOW + 12 * 60_000).toISOString(),
};

function mount(
  sessions: ScreenSessionDTO[],
  opts: {
    canControl?: boolean;
    runFailedCode?: string | null;
    api?: Partial<ChatApi>;
    autoReleaseMs?: number;
    memberId?: string;
  } = {},
) {
  const kit = createFakeScreenRealtime();
  const api = {
    ...createFakeChat().api,
    runScreen: mock(async () => ({ sessions })),
    screenControl: mock(async () => ({ ok: true, controlledBy: 'm1' })),
    screenStop: mock(async () => ({ ok: true, ended: true })),
    ...opts.api,
  } as unknown as ChatApi;
  render(
    <Harness shell={false}>
      <ScreenPanel
        api={api}
        realtime={kit.realtime}
        orgId="o1"
        runId="r1"
        agentName="Renato"
        memberId={opts.memberId ?? 'm1'}
        canControl={opts.canControl ?? true}
        runFailedCode={opts.runFailedCode ?? null}
        now={() => NOW}
        autoReleaseMs={opts.autoReleaseMs ?? 30_000}
      />
    </Harness>,
  );
  return { api, kit };
}
const live = () => screen.findByAltText(T('scrLiveAlt', { name: 'Renato' }));

describe('A36 · painel Tela', () => {
  it('A36: carrega as sessões e liga o canal screen:<runId>; sem quadro mostra "carregando"', async () => {
    const { kit, api } = mount([browser]);
    expect(
      await screen.findByRole('status', { name: T('scrWaitingFrame') }),
    ).toBeTruthy();
    expect(api.runScreen).toHaveBeenCalledWith('o1', 'r1');
    expect(kit.conns.length).toBe(1);
    expect(kit.conns[0]?.runId).toBe('r1');
  });

  it('A36: o quadro do navegador aparece como imagem JPEG', async () => {
    const { kit } = mount([browser]);
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    act(() => kit.conns[0]?.frame({ sessionKind: 'browser', data: 'QUJD' }));
    const img = (await live()) as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('data:image/jpeg;base64,QUJD');
  });

  it('A36: segmentado Navegador|Desktop só com as duas sessões; trocar mostra o outro quadro', async () => {
    const { kit } = mount([browser, desktop]);
    const tabs = await screen.findByRole('tablist', { name: T('scrKinds') });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((x) => x.textContent),
    ).toEqual([T('scrKindBrowser'), T('scrKindDesktop')]);
    act(() => {
      kit.conns[0]?.frame({ sessionKind: 'browser', data: 'QUJD' });
      kit.conns[0]?.frame({ sessionKind: 'desktop', data: 'REVT' });
    });
    expect(((await live()) as HTMLImageElement).src).toContain('QUJD');
    fireEvent.click(
      within(tabs).getByRole('tab', { name: T('scrKindDesktop') }),
    );
    await waitFor(() =>
      expect(
        (
          screen.getByAltText(
            T('scrLiveAlt', { name: 'Renato' }),
          ) as HTMLImageElement
        ).src,
      ).toContain('REVT'),
    );
  });

  it('A36: com uma só sessão há selo do tipo e nenhum segmentado', async () => {
    mount([browser]);
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    expect(screen.queryByRole('tablist', { name: T('scrKinds') })).toBeNull();
    expect(screen.getAllByText(T('scrKindBrowser')).length).toBeGreaterThan(0);
  });

  it('A36: quem não pode controlar só acompanha: sem Assumir nem Parar', async () => {
    mount([browser], { canControl: false });
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    expect(screen.queryByRole('button', { name: T('scrTake') })).toBeNull();
    expect(screen.queryByRole('button', { name: T('scrStop') })).toBeNull();
    expect(screen.getByText(T('scrWatchOnly'))).toBeTruthy();
  });

  it('A45: usa canControl devolvido por GET /runs/:runId/screen mesmo se a prop diferir', async () => {
    mount([browser], {
      canControl: true,
      api: {
        runScreen: mock(async () => ({
          canControl: false,
          sessions: [browser],
        })),
      },
    });
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    expect(screen.queryByRole('button', { name: T('scrTake') })).toBeNull();
    expect(screen.queryByRole('button', { name: T('scrStop') })).toBeNull();
    expect(screen.getByText(T('scrWatchOnly'))).toBeTruthy();
  });

  it('A36: assumir chama a API, mostra Devolver ao agente e passa a enviar entrada', async () => {
    const { kit, api } = mount([browser]);
    fireEvent.click(await screen.findByRole('button', { name: T('scrTake') }));
    await waitFor(() =>
      expect(api.screenControl).toHaveBeenCalledWith('o1', 'r1', {
        sessionId: 's-b',
        action: 'take',
      }),
    );
    expect(
      await screen.findByRole('button', { name: T('scrRelease') }),
    ).toBeTruthy();
    // ao assumir abre a tela cheia: o rodapé traz a dica; o painel embutido traz a completa
    expect(screen.getByText(T('scrFootBrowser'))).toBeTruthy();
    act(() => kit.conns[0]?.frame({ sessionKind: 'browser' }));
    const img = (await live()) as HTMLImageElement;
    Object.defineProperty(img, 'getBoundingClientRect', {
      value: () => ({ left: 0, top: 0, width: 512, height: 320 }),
    });
    fireEvent.mouseDown(img, { clientX: 256, clientY: 160, button: 0 });
    fireEvent.mouseUp(img, { clientX: 256, clientY: 160, button: 0 });
    const viewport = img.closest('[data-control="mine"]') as HTMLElement;
    expect(viewport).toBeTruthy();
    fireEvent.keyDown(viewport, { key: 'a' });
    fireEvent.keyDown(viewport, { key: 'Enter' });
    fireEvent.wheel(viewport, { deltaX: 0, deltaY: 120 });
    const sent = kit.conns[0]?.inputs ?? [];
    expect(sent.every((x) => x.sessionId === 's-b')).toBe(true);
    expect(sent.map((x) => x.input.kind)).toEqual([
      'mouse',
      'text',
      'key',
      'scroll',
    ]);
    expect(sent[0]?.input).toMatchObject({ x: 512, y: 320, button: 'left' });
    expect(sent[1]?.input).toMatchObject({ text: 'a' });
    expect(sent[2]?.input).toMatchObject({ key: 'enter' });
  });

  it('A36: o que a pessoa digita nunca é registrado em log nem fica no DOM', async () => {
    const logs = [
      spyOn(console, 'log'),
      spyOn(console, 'info'),
      spyOn(console, 'warn'),
      spyOn(console, 'error'),
      spyOn(console, 'debug'),
    ];
    const { kit } = mount([browser]);
    fireEvent.click(await screen.findByRole('button', { name: T('scrTake') }));
    await screen.findByRole('button', { name: T('scrRelease') });
    act(() => kit.conns[0]?.frame({ sessionKind: 'browser' }));
    const viewport = (await live()).closest(
      '[data-control="mine"]',
    ) as HTMLElement;
    for (const ch of 'senha-secreta-123')
      fireEvent.keyDown(viewport, { key: ch });
    expect(document.body.textContent).not.toContain('senha-secreta');
    for (const spy of logs)
      expect(JSON.stringify(spy.mock.calls)).not.toContain('senha');
    for (const spy of logs) spy.mockRestore();
  });

  it('A36: ao assumir, a tela abre ampliada com Devolver e Parar; minimizar não devolve o controle', async () => {
    const { kit, api } = mount([browser]);
    fireEvent.click(await screen.findByRole('button', { name: T('scrTake') }));
    const release = await screen.findByRole('button', {
      name: T('scrRelease'),
    });
    const section = release.closest('section') as HTMLElement;
    expect(section.classList.contains('full')).toBe(true);
    expect(screen.getByRole('button', { name: T('scrStop') })).toBeTruthy();
    fireEvent.keyDown(section, { key: 'Escape' });
    expect(section.classList.contains('full')).toBe(true);
    expect(api.screenControl).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: T('scrMinimize') }));
    expect(section.classList.contains('full')).toBe(false);
    expect(api.screenControl).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: T('scrExpand') }));
    expect(section.classList.contains('full')).toBe(true);
    void kit;
  });

  it('A36: Devolver ao agente libera e volta o botão Assumir', async () => {
    const { api } = mount([browser]);
    fireEvent.click(await screen.findByRole('button', { name: T('scrTake') }));
    fireEvent.click(
      await screen.findByRole('button', { name: T('scrRelease') }),
    );
    await waitFor(() =>
      expect(api.screenControl).toHaveBeenLastCalledWith('o1', 'r1', {
        sessionId: 's-b',
        action: 'release',
      }),
    );
    expect(
      await screen.findByRole('button', { name: T('scrTake') }),
    ).toBeTruthy();
  });

  it('A36: 409 screen_control_taken mostra quem controla', async () => {
    mount([browser], {
      api: {
        screenControl: mock(async () => {
          throw new ApiError(409, 'screen_control_taken');
        }) as never,
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: T('scrTake') }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      T('scrErr_taken', { name: T('scrTakenUnknown') }),
    );
    expect(screen.queryByRole('button', { name: T('scrRelease') })).toBeNull();
  });

  it('A36: 403 not_owner_or_starter vira alerta', async () => {
    mount([browser], {
      api: {
        screenControl: mock(async () => {
          throw new ApiError(403, 'not_owner_or_starter');
        }) as never,
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: T('scrTake') }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      T('scrErr_forbidden'),
    );
  });

  it('A36: perder o WS por mais que o prazo devolve o controle automaticamente', async () => {
    const { kit } = mount([browser], { autoReleaseMs: 30 });
    fireEvent.click(await screen.findByRole('button', { name: T('scrTake') }));
    await screen.findByRole('button', { name: T('scrRelease') });
    act(() => kit.conns[0]?.drop());
    expect(
      await screen.findByText(T('scrAutoReleased', { name: 'Renato' })),
    ).toBeTruthy();
    expect(
      await screen.findByRole('button', { name: T('scrTake') }),
    ).toBeTruthy();
  });

  it('A36: o evento control.changed com auto:true também devolve', async () => {
    const { kit } = mount([browser]);
    fireEvent.click(await screen.findByRole('button', { name: T('scrTake') }));
    await screen.findByRole('button', { name: T('scrRelease') });
    act(() =>
      kit.emit({
        type: 'screen.control.changed',
        runId: 'r1',
        sessionId: 's-b',
        controlledBy: null,
        auto: true,
      } as never),
    );
    expect(
      await screen.findByText(T('scrAutoReleased', { name: 'Renato' })),
    ).toBeTruthy();
  });

  it('A36: Parar chama a API e usa o estilo de perigo', async () => {
    const { api } = mount([browser]);
    const stop = await screen.findByRole('button', { name: T('scrStop') });
    expect(stop.className).toContain('danger');
    fireEvent.click(stop);
    await waitFor(() =>
      expect(api.screenStop).toHaveBeenCalledWith('o1', 'r1', {
        sessionId: 's-b',
      }),
    );
  });

  it('A36: ordem de foco no painel: Assumir/Devolver antes de Parar', async () => {
    mount([browser]);
    const take = await screen.findByRole('button', { name: T('scrTake') });
    const stop = screen.getByRole('button', { name: T('scrStop') });
    expect(
      take.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe('A36 · falha ao ligar o canal da tela', () => {
  for (const code of ['viewer_limit', 'screen_forbidden']) {
    it(`A36: subscribed ok:false (${code}) mostra erro visível com "Tentar de novo"`, async () => {
      const { kit } = mount([browser]);
      await screen.findByRole('status', { name: T('scrWaitingFrame') });
      act(() => kit.conns[0]?.subscribed({ ok: false, code }));
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(T(`scrSubErr_${code}`));
      const before = kit.conns.length;
      fireEvent.click(within(alert).getByRole('button', { name: T('retry') }));
      await waitFor(() => expect(kit.conns.length).toBe(before + 1));
      act(() => kit.conns.at(-1)?.subscribed({ ok: true }));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });
  }
});

describe('A37 · pedido de ajuda', () => {
  const help = {
    ...browser,
    helpRequested: {
      motivo: 'Preciso que você entre na conta.',
      at: '2026-12-01T11:59:00.000Z',
    },
  };

  it('A37: banner com o nome do agente, motivo rotulado e Assumir controle', async () => {
    mount([help]);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(T('scrHelpTitle', { name: 'Renato' }));
    expect(alert.textContent).toContain(T('scrUntrusted'));
    expect(alert.textContent).toContain('Preciso que você entre na conta.');
    expect(
      within(alert).getByRole('button', { name: T('scrTake') }),
    ).toBeTruthy();
  });

  it('A37: motivo é texto puro (sem HTML interpretado)', async () => {
    mount([
      {
        ...help,
        helpRequested: {
          motivo: '<img src=x onerror=alert(1)>',
          at: help.helpRequested.at,
        },
      },
    ]);
    const alert = await screen.findByRole('alert');
    expect(alert.querySelector('img')).toBeNull();
    expect(alert.textContent).toContain('<img src=x');
  });

  it('A37: quem não controla vê o banner sem o botão', async () => {
    mount([help], { canControl: false });
    const alert = await screen.findByRole('alert');
    expect(within(alert).queryByRole('button')).toBeNull();
  });

  it('A37: o evento browser.help.requested mostra e help.resolved some', async () => {
    const { kit } = mount([browser]);
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    expect(screen.queryByRole('alert')).toBeNull();
    act(() =>
      kit.emit({
        type: 'browser.help.requested',
        runId: 'r1',
        agentId: 'a3',
        motivo: 'Resolva o captcha',
        at: '2026-12-01T12:00:00.000Z',
      } as never),
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Resolva o captcha',
    );
    act(() =>
      kit.emit({
        type: 'browser.help.resolved',
        runId: 'r1',
        agentId: 'a3',
        outcome: 'resolved',
      } as never),
    );
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('A37/A40: execução falhada com help_timeout mostra "pedido expirou"', async () => {
    mount([browser], { runFailedCode: 'help_timeout' });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      T('scrHelpTimeoutTitle', { name: 'Renato' }),
    );
    expect(alert.textContent).toContain('help_timeout');
  });

  it('A37: assumir pelo banner chama a mesma API de controle', async () => {
    const { api } = mount([help]);
    fireEvent.click(
      within(await screen.findByRole('alert')).getByRole('button', {
        name: T('scrTake'),
      }),
    );
    await waitFor(() => expect(api.screenControl).toHaveBeenCalled());
  });
});

describe('A40 · estados do painel', () => {
  it('A40: sem sessão', async () => {
    mount([]);
    expect(await screen.findByText(T('scrNoSessionTitle'))).toBeTruthy();
  });

  it('A40: carregando as sessões usa aria-busy', () => {
    mount([], { api: { runScreen: (() => new Promise(() => {})) as never } });
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
  });

  it('A40: marcador sensitive_focus mostra o aviso, sem imagem', async () => {
    const { kit } = mount([browser]);
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    act(() =>
      kit.conns[0]?.frame({
        sessionKind: 'browser',
        data: undefined,
        placeholder: 'sensitive_focus',
      }),
    );
    expect(await screen.findByText(T('scrSensitive'))).toBeTruthy();
    expect(
      screen.queryByAltText(T('scrLiveAlt', { name: 'Renato' })),
    ).toBeNull();
  });

  it('A40: sessão de desktop com ≤ 60 s mostra "expirando"', async () => {
    mount([{ ...desktop, expiresAt: new Date(NOW + 30_000).toISOString() }]);
    expect(await screen.findByText(T('scrExpiring'))).toBeTruthy();
  });

  it('A40: desktop.session.ended por expiração mostra "expirada"; permissão revogada, o próprio aviso', async () => {
    const { kit } = mount([desktop]);
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    act(() =>
      kit.emit({
        type: 'desktop.session.ended',
        runId: 'r1',
        agentId: 'a3',
        sessionId: 's-d',
        endReason: 'expired',
      } as never),
    );
    expect(
      await screen.findByText(T('scrExpired', { name: 'Renato' })),
    ).toBeTruthy();
  });

  it('A40: permissions_revoked mostra alerta com "Como conceder"', async () => {
    const { kit } = mount([desktop]);
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    act(() =>
      kit.emit({
        type: 'desktop.session.ended',
        runId: 'r1',
        agentId: 'a3',
        sessionId: 's-d',
        endReason: 'permissions_revoked',
      } as never),
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      T('scrPermRevoked'),
    );
  });

  it('A40: sessão que termina some e volta ao estado "sem sessão"', async () => {
    const { kit } = mount([browser]);
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    act(() =>
      kit.emit({
        type: 'browser.session.ended',
        runId: 'r1',
        agentId: 'a3',
        sessionId: 's-b',
        endReason: 'run_ended',
      } as never),
    );
    expect(await screen.findByText(T('scrNoSessionTitle'))).toBeTruthy();
  });

  it('A40: sessão iniciada por evento aparece sem recarregar', async () => {
    const { kit } = mount([]);
    await screen.findByText(T('scrNoSessionTitle'));
    act(() =>
      kit.emit({
        type: 'browser.session.started',
        runId: 'r1',
        agentId: 'a3',
        sessionId: 's-b',
      } as never),
    );
    expect(
      await screen.findByRole('status', { name: T('scrWaitingFrame') }),
    ).toBeTruthy();
  });

  it('A40: evento de outra execução é ignorado', async () => {
    const { kit } = mount([]);
    await screen.findByText(T('scrNoSessionTitle'));
    act(() =>
      kit.emit({
        type: 'browser.session.started',
        runId: 'outra',
        agentId: 'a3',
        sessionId: 'x',
      } as never),
    );
    expect(
      screen.queryByRole('status', { name: T('scrWaitingFrame') }),
    ).toBeNull();
  });
});
