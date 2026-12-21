import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { AgentDTO } from '../chat/types';
import { createFakeScreenRealtime } from '../screen/fakeScreen';
import { AppShell } from '../shell/AppShell';
import { Harness, T } from '../testShell';
import { DesktopBar, DesktopBarHost } from './DesktopBar';

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const BAR = T('deskBarText', { name: 'Renato' });
const NOW = Date.parse('2026-12-01T12:00:00.000Z');
const item = (over = {}) => ({
  sessionId: 's-d',
  runId: 'r1',
  agentName: 'Renato',
  expiresAt: new Date(NOW + 12 * 60_000).toISOString(),
  canStop: true,
  ...over,
});

describe('A39 · barra fixa do desktop', () => {
  it('A39: sem sessão não renderiza nada', () => {
    render(
      <Harness shell={false}>
        <DesktopBar items={[]} now={NOW} onStop={() => {}} />
      </Harness>,
    );
    expect(screen.queryByRole('status', { name: BAR })).toBeNull();
  });

  it('A39: mostra o agente, o tempo restante e Parar (perigo) para quem pode', () => {
    const onStop = mock(() => {});
    render(
      <Harness shell={false}>
        <DesktopBar items={[item()]} now={NOW} onStop={onStop} />
      </Harness>,
    );
    const bar = screen.getByRole('status', { name: BAR });
    expect(bar.textContent).toContain(T('deskBarText', { name: 'Renato' }));
    expect(bar.textContent).toContain('12 min');
    const stop = within(bar).getByRole('button', {
      name: T('deskBarStopAria', { name: 'Renato' }),
    });
    expect(stop.className).toContain('danger');
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 's-d', runId: 'r1' }),
    );
  });

  it('A39: sem direito de parar, a barra aparece sem o botão', () => {
    render(
      <Harness shell={false}>
        <DesktopBar
          items={[item({ canStop: false })]}
          now={NOW}
          onStop={() => {}}
        />
      </Harness>,
    );
    expect(screen.getByRole('status', { name: BAR }).textContent).toContain(
      T('deskBarText', { name: 'Renato' }),
    );
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('A39: com ≤ 60 s fica no estado "expirando"', () => {
    render(
      <Harness shell={false}>
        <DesktopBar
          items={[item({ expiresAt: new Date(NOW + 45_000).toISOString() })]}
          now={NOW}
          onStop={() => {}}
        />
      </Harness>,
    );
    const bar = screen.getByRole('status', { name: BAR });
    expect(bar.getAttribute('data-expiring')).toBe('true');
    expect(bar.textContent).toContain(T('deskBarExpiring'));
  });

  it('A39: sessão "até o fim da execução" não mostra horário', () => {
    render(
      <Harness shell={false}>
        <DesktopBar
          items={[item({ expiresAt: undefined })]}
          now={NOW}
          onStop={() => {}}
        />
      </Harness>,
    );
    expect(screen.getByRole('status', { name: BAR }).textContent).toContain(
      T('deskBarUntilRunEnds'),
    );
  });

  it('A39: a barra é o primeiro item do conteúdo do AppShell (foco: Parar antes do conteúdo)', () => {
    render(
      <Harness shell={false}>
        <AppShell
          userId="u1"
          onOpenPalette={() => {}}
          sidebar={() => null}
          banner={<DesktopBar items={[item()]} now={NOW} onStop={() => {}} />}
        >
          <button type="button">conteúdo</button>
        </AppShell>
      </Harness>,
    );
    const stop = screen.getByRole('button', {
      name: T('deskBarStopAria', { name: 'Renato' }),
    });
    const content = screen.getByRole('button', { name: 'conteúdo' });
    const menu = screen.getByRole('button', { name: T('openMenu') });
    expect(
      menu.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
    expect(
      stop.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe('A39 · host da barra (carga inicial e eventos)', () => {
  const agents = [
    { id: 'a3', name: 'Renato', desktopEnabled: true },
    { id: 'a1', name: 'Yardie', desktopEnabled: false },
  ] as AgentDTO[];
  function mountHost(opts: { isOwner: boolean; visible?: boolean }) {
    const kit = createFakeScreenRealtime();
    const api = {
      ...createFakeChat().api,
      browserDesktop: mock(async (_o: string, id: string) => ({
        settings: {
          browserEnabled: false,
          desktopEnabled: true,
          browserProfileResetAt: null,
        },
        domains: [],
        apps: [],
        runner: {
          online: true,
          browser: { installed: true },
          desktop: {
            platform: 'darwin',
            supported: true,
            accessibility: 'granted',
            screenRecording: 'granted',
          },
        },
        activeSessions:
          id === 'a3'
            ? [
                {
                  kind: 'desktop',
                  sessionId: 's-d',
                  runId: 'r1',
                  expiresAt: new Date(Date.now() + 600_000).toISOString(),
                },
              ]
            : [],
      })),
      runScreen: mock(async () => ({
        sessions:
          opts.visible === false
            ? []
            : [
                {
                  kind: 'desktop',
                  sessionId: 's-d',
                  controlledBy: null,
                  helpRequested: null,
                },
              ],
      })),
      screenStop: mock(async () => ({ ok: true, ended: true })),
    } as unknown as ChatApi;
    render(
      <Harness shell={false}>
        <DesktopBarHost
          api={api}
          realtime={kit.realtime}
          orgId="o1"
          isOwner={opts.isOwner}
          agents={agents}
        />
      </Harness>,
    );
    return { api, kit };
  }

  it('A39: na carga inicial mostra a barra de quem tem sessão ativa e o dono para', async () => {
    const { api } = mountHost({ isOwner: true });
    const bar = await screen.findByRole('status', { name: BAR });
    expect(bar.textContent).toContain(T('deskBarText', { name: 'Renato' }));
    fireEvent.click(
      within(bar).getByRole('button', {
        name: T('deskBarStopAria', { name: 'Renato' }),
      }),
    );
    await waitFor(() =>
      expect(api.screenStop).toHaveBeenCalledWith('o1', 'r1', {
        sessionId: 's-d',
      }),
    );
  });

  it('A39: desktop.session.ended remove a barra; started adiciona', async () => {
    const { kit } = mountHost({ isOwner: true });
    await screen.findByRole('status', { name: BAR });
    act(() =>
      kit.emit({
        type: 'desktop.session.ended',
        runId: 'r1',
        agentId: 'a3',
        sessionId: 's-d',
        endReason: 'stopped_by_user',
      } as never),
    );
    await waitFor(() =>
      expect(screen.queryByRole('status', { name: BAR })).toBeNull(),
    );
    act(() =>
      kit.emit({
        type: 'desktop.session.started',
        runId: 'r2',
        agentId: 'a3',
        sessionId: 's-2',
      } as never),
    );
    expect(
      (await screen.findByRole('status', { name: BAR })).textContent,
    ).toContain(T('deskBarText', { name: 'Renato' }));
  });

  it('A39: snapshot atrasado não ressuscita sessão encerrada por evento durante a carga', async () => {
    let release: (v: unknown) => void = () => {};
    const kit = createFakeScreenRealtime();
    const api = {
      ...createFakeChat().api,
      browserDesktop: mock(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      ),
      runScreen: mock(async () => ({ sessions: [] })),
      screenStop: mock(async () => ({ ok: true, ended: true })),
    } as unknown as ChatApi;
    render(
      <Harness shell={false}>
        <DesktopBarHost
          api={api}
          realtime={kit.realtime}
          orgId="o1"
          isOwner
          agents={agents}
        />
      </Harness>,
    );
    await waitFor(() => expect(api.browserDesktop).toHaveBeenCalled());
    act(() =>
      kit.emit({
        type: 'desktop.session.ended',
        runId: 'r1',
        agentId: 'a3',
        sessionId: 's-d',
        endReason: 'stopped_by_user',
      } as never),
    );
    await act(async () => {
      release({
        settings: {
          browserEnabled: false,
          desktopEnabled: true,
          browserProfileResetAt: null,
        },
        domains: [],
        apps: [],
        runner: {
          online: true,
          browser: { installed: true },
          desktop: {
            platform: 'darwin',
            supported: true,
            accessibility: 'granted',
            screenRecording: 'granted',
          },
        },
        activeSessions: [{ kind: 'desktop', sessionId: 's-d', runId: 'r1' }],
      });
    });
    expect(screen.queryByRole('status', { name: BAR })).toBeNull();
  });

  it('A39: quem não é dono nem enxerga a sessão no run vê a barra sem Parar', async () => {
    mountHost({ isOwner: false, visible: false });
    const bar = await screen.findByRole('status', { name: BAR });
    await waitFor(() => expect(within(bar).queryByRole('button')).toBeNull());
  });

  it('A39: quem enxerga a sessão no run (iniciador/controlador) recebe Parar', async () => {
    mountHost({ isOwner: false, visible: true });
    const bar = await screen.findByRole('status', { name: BAR });
    expect(
      await within(bar).findByRole('button', {
        name: T('deskBarStopAria', { name: 'Renato' }),
      }),
    ).toBeTruthy();
  });
});
