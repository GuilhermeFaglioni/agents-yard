import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { passo10 } from '../i18n/passo10';
import { createFakeScreenRealtime } from '../screen/fakeScreen';
import type {
  ScreenNavResult,
  ScreenSessionDTO,
  ScreenTab,
} from '../screen/types';
import { Harness, T } from '../testShell';
import { ScreenPanel } from './ScreenPanel';

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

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
};
const TABS: ScreenTab[] = [
  {
    id: 'a',
    url: 'https://noticias.exemplo.com/',
    title: 'Notícias',
    active: true,
  },
  {
    id: 'b',
    url: 'https://exemplo.org/x',
    title: '<b>Oferta!</b>',
    active: false,
  },
];

function mount(
  sessions: ScreenSessionDTO[],
  opts: { canControl?: boolean; memberId?: string } = {},
) {
  const kit = createFakeScreenRealtime();
  const api = {
    ...createFakeChat().api,
    runScreen: mock(async () => ({ sessions })),
    screenControl: mock(async () => ({ ok: true, controlledBy: 'm1' })),
    screenStop: mock(async () => ({ ok: true, ended: true })),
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
        now={() => Date.parse('2026-12-01T12:00:00.000Z')}
      />
    </Harness>,
  );
  return { api, kit };
}
const sendTabs = (kit: ReturnType<typeof mount>['kit'], tabs = TABS) =>
  act(() =>
    kit.conns[0]?.tabs({
      type: 'screen.tabs',
      runId: 'r1',
      sessionKind: 'browser',
      tabs,
    }),
  );
const navResult = (
  kit: ReturnType<typeof mount>['kit'],
  r: Partial<ScreenNavResult> = {},
) =>
  act(() =>
    kit.conns[0]?.navResult({
      type: 'screen.nav.result',
      runId: 'r1',
      ok: true,
      ...r,
    }),
  );
async function takeControl(kit: ReturnType<typeof mount>['kit']) {
  fireEvent.click(await screen.findByRole('button', { name: T('scrTake') }));
  await screen.findByRole('button', { name: T('scrRelease') });
  sendTabs(kit);
}
const inputs = (kit: ReturnType<typeof mount>['kit']) =>
  (kit.conns[0]?.inputs ?? []).map((x) => x.input);
const address = () =>
  screen.getByRole('textbox', { name: T('scrNavAddress') }) as HTMLInputElement;

describe('A6 · abas e barra de endereço (R7)', () => {
  it('aparecem só na sessão de navegador, com título e URL como texto', async () => {
    const { kit } = mount([browser]);
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    sendTabs(kit);
    const list = screen.getByRole('tablist', { name: T('scrNavTabs') });
    const tabs = within(list).getAllByRole('tab');
    expect(tabs.map((x) => x.textContent)).toEqual([
      'Notícias',
      '<b>Oferta!</b>',
    ]);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('false');
    expect(address().value).toBe('https://noticias.exemplo.com/');
  });

  it('título e URL nunca viram HTML nem link', async () => {
    const { kit } = mount([browser]);
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    sendTabs(kit, [
      {
        id: 'a',
        url: 'https://exemplo.org/"><i>x</i>',
        title: '<b>Oferta!</b>',
        active: true,
      },
    ]);
    const group = screen.getByRole('group', {
      name: T('scrNavGroup', { name: 'Renato' }),
    });
    expect(group.querySelector('b, i, a')).toBeNull();
    expect(group.textContent).toContain('<b>Oferta!</b>');
  });

  it('na sessão de desktop não há faixa de abas nem endereço', async () => {
    const { kit } = mount([desktop]);
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    sendTabs(kit);
    expect(screen.queryByRole('tablist', { name: T('scrNavTabs') })).toBeNull();
    expect(
      screen.queryByRole('textbox', { name: T('scrNavAddress') }),
    ).toBeNull();
  });

  it('quem não controla vê tudo desabilitado, com "Só leitura" e "~2 fps"', async () => {
    const { kit } = mount([browser]);
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    sendTabs(kit);
    expect(address().readOnly).toBe(true);
    expect(screen.getByText(T('scrNavReadOnly'))).toBeTruthy();
    for (const name of [
      T('scrNavBack'),
      T('scrNavForward'),
      T('scrNavReload'),
      T('scrNavNewTab'),
      T('scrNavCloseTab', { title: 'Notícias' }),
    ])
      expect(
        (screen.getByRole('button', { name }) as HTMLButtonElement).disabled,
      ).toBe(true);
    expect(
      (screen.getByRole('tab', { name: 'Notícias' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByText(T('scrFpsWatch'))).toBeTruthy();
    expect(screen.getByText(T('scrWatchingBrowser'))).toBeTruthy();
    fireEvent.keyDown(address(), { key: 'Enter' });
    expect(inputs(kit)).toEqual([]);
  });

  it('com outro membro controlando: selo "Maria controla", leitura e "até 10 fps"', async () => {
    const { kit } = mount([
      { ...browser, controlledBy: { memberId: 'm2', name: 'Maria' } },
    ]);
    await screen.findByRole('status', { name: T('scrWaitingFrame') });
    sendTabs(kit);
    expect(
      screen.getByText(T('scrOtherControls', { name: 'Maria' })),
    ).toBeTruthy();
    expect(screen.getByText(T('scrFpsControl'))).toBeTruthy();
    expect(address().readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: T('scrTake') })).toBeNull();
    expect(screen.getByText(T('scrOtherHint', { name: 'Maria' }))).toBeTruthy();
  });

  it('assumir habilita a barra; Enter envia nav goto e as setas não vão à página', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    expect(address().readOnly).toBe(false);
    expect(screen.queryByText(T('scrNavReadOnly'))).toBeNull();
    fireEvent.change(address(), { target: { value: 'exemplo.org' } });
    fireEvent.keyDown(address(), { key: 'e' });
    fireEvent.keyDown(address(), { key: 'ArrowLeft' });
    fireEvent.keyDown(address(), { key: 'Enter' });
    expect(inputs(kit)).toEqual([
      { kind: 'nav', navAction: 'goto', url: 'exemplo.org' },
    ]);
    expect(kit.conns[0]?.inputs[0]?.sessionId).toBe('s-b');
  });

  it('Enter com o campo vazio não envia nada', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    fireEvent.change(address(), { target: { value: '   ' } });
    fireEvent.keyDown(address(), { key: 'Enter' });
    expect(inputs(kit)).toEqual([]);
  });

  it('voltar, avançar, recarregar, aba, fechar e nova aba enviam nav', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    fireEvent.click(screen.getByRole('button', { name: T('scrNavBack') }));
    fireEvent.click(screen.getByRole('button', { name: T('scrNavForward') }));
    fireEvent.click(screen.getByRole('button', { name: T('scrNavReload') }));
    fireEvent.click(screen.getByRole('tab', { name: '<b>Oferta!</b>' }));
    fireEvent.click(
      screen.getByRole('button', {
        name: T('scrNavCloseTab', { title: '<b>Oferta!</b>' }),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: T('scrNavNewTab') }));
    expect(inputs(kit)).toEqual([
      { kind: 'nav', navAction: 'back' },
      { kind: 'nav', navAction: 'forward' },
      { kind: 'nav', navAction: 'reload' },
      { kind: 'nav', navAction: 'tab_activate', tabId: 'b' },
      { kind: 'nav', navAction: 'tab_close', tabId: 'b' },
      { kind: 'nav', navAction: 'tab_new' },
    ]);
  });

  it('o endereço acompanha a aba ativa quando chega screen.tabs', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    sendTabs(kit, [
      {
        id: 'a',
        url: 'https://noticias.exemplo.com/',
        title: 'Notícias',
        active: false,
      },
      { id: 'b', url: 'https://exemplo.org/x', title: 'Outra', active: true },
    ]);
    expect(address().value).toBe('https://exemplo.org/x');
  });

  it('mostra "até 10 fps" no cabeçalho ao controlar', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    expect(screen.getByText(T('scrFpsControl'))).toBeTruthy();
  });
});

describe('A6 · erros da barra', () => {
  for (const code of [
    'domain_not_allowed',
    'invalid_url',
    'tab_not_found',
    'last_tab',
    'tab_limit',
  ] as const) {
    it(`${code} aparece traduzido, junto da barra, e some ao dispensar`, async () => {
      const { kit } = mount([browser]);
      await takeControl(kit);
      navResult(kit, { ok: false, code });
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain(T(`scrNavErr_${code}`));
      expect(T(`scrNavErr_${code}`)).not.toBe(`scrNavErr_${code}`);
      fireEvent.click(screen.getByRole('button', { name: T('scrNavDismiss') }));
      expect(screen.queryByText(T(`scrNavErr_${code}`))).toBeNull();
    });
  }

  it('o campo fica inválido e ligado ao erro; a tentativa permanece', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    fireEvent.change(address(), {
      target: { value: 'https://site-estranho.net' },
    });
    fireEvent.keyDown(address(), { key: 'Enter' });
    navResult(kit, { ok: false, code: 'domain_not_allowed' });
    expect(address().getAttribute('aria-invalid')).toBe('true');
    const err = document.getElementById(
      address().getAttribute('aria-describedby') ?? '',
    );
    expect(err?.textContent).toContain(T('scrNavErr_domain_not_allowed'));
    expect(address().value).toBe('https://site-estranho.net');
  });

  it('o erro some no próximo resultado com sucesso', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    navResult(kit, { ok: false, code: 'last_tab' });
    expect(screen.getByText(T('scrNavErr_last_tab'))).toBeTruthy();
    navResult(kit, { ok: true });
    expect(screen.queryByText(T('scrNavErr_last_tab'))).toBeNull();
  });

  it('código desconhecido cai na mensagem genérica', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    navResult(kit, { ok: false, code: 'outro' as never });
    expect(screen.getByText(T('scrErr_failed'))).toBeTruthy();
  });

  it('i18n: pt-BR e en-US têm as mesmas chaves de navegação', () => {
    const pt = Object.keys(passo10['pt-BR']).filter((k) =>
      /^scrNav|^scrFps/.test(k),
    );
    const en = Object.keys(passo10['en-US']).filter((k) =>
      /^scrNav|^scrFps/.test(k),
    );
    expect(pt.length).toBeGreaterThan(10);
    expect(en.sort()).toEqual(pt.sort());
  });
});

describe('A6 · tela cheia e foco', () => {
  it('tela cheia segue o wireframe: barra de controle, abas, endereço e rodapé com fps', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    const dialog = screen.getByRole('dialog', {
      name: T('scrFullLabel', { name: 'Renato' }),
    });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(within(dialog).getByText(T('scrYouControl'))).toBeTruthy();
    expect(
      within(dialog).getByText(T('scrPaused', { name: 'Renato' })),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole('button', { name: T('scrMinimize') }),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole('button', { name: T('scrRelease') }),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole('button', { name: T('scrStop') }),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole('tablist', { name: T('scrNavTabs') }),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole('textbox', { name: T('scrNavAddress') }),
    ).toBeTruthy();
    expect(within(dialog).getByText(T('scrFpsControl'))).toBeTruthy();
    expect(within(dialog).getByText(T('scrFootBrowser'))).toBeTruthy();
  });

  it('ao abrir a tela cheia o foco vai para a barra superior', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    const dialog = screen.getByRole('dialog');
    await waitFor(() =>
      expect(document.activeElement?.closest('[data-fullbar]')).toBeTruthy(),
    );
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('depois de Minimizar tela o foco vai para Ampliar tela e o diálogo some', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    fireEvent.click(screen.getByRole('button', { name: T('scrMinimize') }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const expand = screen.getByRole('button', { name: T('scrExpand') });
    await waitFor(() => expect(document.activeElement).toBe(expand));
    // a barra segue editável no painel embutido
    expect(address().readOnly).toBe(false);
  });

  it('Devolver ao agente também fecha a tela cheia', async () => {
    const { kit, api } = mount([browser]);
    await takeControl(kit);
    fireEvent.click(screen.getByRole('button', { name: T('scrRelease') }));
    await waitFor(() =>
      expect(api.screenControl).toHaveBeenLastCalledWith('o1', 'r1', {
        sessionId: 's-b',
        action: 'release',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(address().readOnly).toBe(true);
    // assumir de novo reabre ampliada
    fireEvent.click(await screen.findByRole('button', { name: T('scrTake') }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('o erro da barra aparece também na tela cheia, abaixo da barra', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    navResult(kit, { ok: false, code: 'invalid_url' });
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(T('scrNavErr_invalid_url'))).toBeTruthy();
  });

  it('os eventos de teclado da barra não chegam ao viewport da página', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    act(() => kit.conns[0]?.frame({ sessionKind: 'browser' }));
    fireEvent.keyDown(address(), { key: 'a' });
    fireEvent.keyDown(address(), { key: 'Backspace' });
    expect(inputs(kit)).toEqual([]);
  });
});

describe('A6 · rejeição do servidor na barra', () => {
  it('URL rejeitada pelo servidor mostra erro na barra', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    fireEvent.change(address(), {
      target: { value: 'https://exemplo.org/' + 'a'.repeat(2100) },
    });
    fireEvent.keyDown(address(), { key: 'Enter' });
    act(() => kit.conns[0]?.rejected('invalid_input'));
    expect(screen.getByText(T('scrNavErr_invalid_url'))).toBeTruthy();
  });

  it('rejeição de entrada que não é de navegação não mostra erro na barra', async () => {
    const { kit } = mount([browser]);
    await takeControl(kit);
    act(() => kit.conns[0]?.rejected('rate_limited'));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
