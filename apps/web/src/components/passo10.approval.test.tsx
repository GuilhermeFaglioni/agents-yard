import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ApprovalDTO } from '../chat/types';
import { plainConnectorText } from '../connections/model';
import { Harness, T } from '../testShell';
import { ApprovalCard } from './ApprovalCard';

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
  title: 'Sessão de desktop',
  detail: 'abrir o app Notas e escrever “teste”',
  toolName: 'desktop_session',
  deciderScope: 'owner',
  status: 'pending',
  decidedBy: null,
  expiresAt: '2026-12-01T12:10:00.000Z',
  createdAt: '2026-12-01T12:00:00.000Z',
  ...over,
});

function mount(a: ApprovalDTO, isOwner: boolean) {
  const onDecide = mock(async (..._args: unknown[]) => {});
  render(
    <Harness shell={false}>
      <ApprovalCard
        approval={a}
        onDecide={onDecide}
        isOwner={isOwner}
        agentName="Renato"
      />
    </Harness>,
  );
  return onDecide;
}
const openDialog = async () => {
  const trigger = screen.getByRole('button', {
    name: T('desktopApprovalReview'),
  });
  fireEvent.click(trigger);
  return {
    trigger,
    dlg: await screen.findByRole('dialog', {
      name: T('desktopApprovalTitle', { name: 'Renato' }),
    }),
  };
};

describe('A38 · aprovação de sessão de desktop', () => {
  it('A38: três validades, 15 min pré-marcada, motivo rotulado como não confiável', async () => {
    mount(approval(), true);
    const { dlg } = await openDialog();
    const radios = within(dlg).getAllByRole('radio') as HTMLInputElement[];
    expect(radios.length).toBe(3);
    expect(radios.map((r) => r.checked)).toEqual([true, false, false]);
    expect(
      within(dlg).getByLabelText(T('validity_15m'), { exact: false }),
    ).toBeTruthy();
    expect(
      within(dlg).getByLabelText(T('validity_1h'), { exact: false }),
    ).toBeTruthy();
    expect(
      within(dlg).getByLabelText(T('validity_run'), { exact: false }),
    ).toBeTruthy();
    expect(dlg.textContent).toContain(T('scrReasonUntrusted'));
    expect(dlg.textContent).toContain('abrir o app Notas');
  });

  for (const [value, label] of [
    ['15m', 'validity_15m'],
    ['1h', 'validity_1h'],
    ['run', 'validity_run'],
  ] as const) {
    it(`A38: aprovar com validade ${value} envia validity e nunca rememberRule`, async () => {
      const onDecide = mount(approval(), true);
      const { dlg } = await openDialog();
      fireEvent.click(within(dlg).getByLabelText(T(label), { exact: false }));
      fireEvent.click(within(dlg).getByRole('button', { name: T('approve') }));
      await waitFor(() =>
        expect(onDecide).toHaveBeenCalledWith('ap1', 'approve', {
          validity: value,
        }),
      );
    });
  }

  it('A38: negar não envia validade nem regra', async () => {
    const onDecide = mount(approval(), true);
    const { dlg } = await openDialog();
    fireEvent.click(within(dlg).getByRole('button', { name: T('deny') }));
    await waitFor(() => expect(onDecide).toHaveBeenCalledWith('ap1', 'deny'));
  });

  it('A38: membro vê controles desabilitados e o aviso "só o dono"', async () => {
    const onDecide = mount(approval(), false);
    const { dlg } = await openDialog();
    expect(dlg.querySelector('fieldset')?.hasAttribute('disabled')).toBe(true);
    expect(within(dlg).getByText(T('desktopOwnerOnly'))).toBeTruthy();
    for (const name of ['approve', 'deny'])
      expect(
        (
          within(dlg).getByRole('button', {
            name: T(name),
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('A38/A42: Esc fecha o diálogo e devolve o foco ao gatilho', async () => {
    mount(approval(), true);
    const { dlg, trigger } = await openDialog();
    fireEvent.keyDown(dlg, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
});

describe('A38 · atalho perigoso', () => {
  const dangerous = approval({
    toolName: 'desktop_dangerous',
    title: 'Atalho cmd+space',
    detail: 'Ação perigosa no desktop (key)',
  });

  it('A38: sem seletor de validade; "Aprovar esta ação" envia só a decisão', async () => {
    const onDecide = mount(dangerous, true);
    fireEvent.click(
      screen.getByRole('button', { name: T('desktopApprovalReview') }),
    );
    const dlg = await screen.findByRole('dialog', {
      name: T('desktopDangerTitle', { name: 'Renato' }),
    });
    expect(within(dlg).queryAllByRole('radio').length).toBe(0);
    expect(dlg.textContent).toContain('Atalho cmd+space');
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('desktopApproveAction') }),
    );
    await waitFor(() =>
      expect(onDecide).toHaveBeenCalledWith('ap1', 'approve'),
    );
  });

  it('A38: o motivo/resumo do atalho perigoso também é rotulado como não confiável (cartão e diálogo)', async () => {
    mount(dangerous, true);
    expect(document.body.textContent).toContain(T('scrReasonUntrusted'));
    fireEvent.click(
      screen.getByRole('button', { name: T('desktopApprovalReview') }),
    );
    const dlg = await screen.findByRole('dialog');
    expect(dlg.textContent).toContain(T('scrReasonUntrusted'));
  });

  it('A38: membro vê a variante desabilitada', async () => {
    mount(dangerous, false);
    fireEvent.click(
      screen.getByRole('button', { name: T('desktopApprovalReview') }),
    );
    const dlg = await screen.findByRole('dialog');
    expect(dlg.querySelector('fieldset')?.hasAttribute('disabled')).toBe(true);
    expect(
      (
        within(dlg).getByRole('button', {
          name: T('desktopApproveAction'),
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

describe('A38 · navegador e estados finais', () => {
  it('A38: browser_navigate usa o cartão comum, marcado Navegador; negar não oferece "lembrar"', async () => {
    const onDecide = mount(
      approval({
        toolName: 'browser_navigate',
        deciderScope: 'channel',
        title: 'Abrir blog.exemplo.com',
        detail: 'https://blog.exemplo.com/post',
      }),
      false,
    );
    expect(screen.getByText(T('approvalBrowserBadge'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('deny') }));
    expect(screen.queryByLabelText(T('ruleDenyFieldLabel'))).toBeNull();
    await waitFor(() => expect(onDecide).toHaveBeenCalledWith('ap1', 'deny'));
  });

  it('A38: browser_submit também é decidido por qualquer membro', async () => {
    const onDecide = mount(
      approval({
        toolName: 'browser_submit',
        deciderScope: 'channel',
        title: 'Enviar formulário em blog.exemplo.com',
        detail: 'https://blog.exemplo.com/login: email',
      }),
      false,
    );
    fireEvent.click(screen.getByRole('button', { name: T('approve') }));
    await waitFor(() =>
      expect(onDecide).toHaveBeenCalledWith('ap1', 'approve'),
    );
  });

  it('A38: negada e expirada mostram o desfecho; sem botões', () => {
    mount(
      approval({
        status: 'denied',
        decidedBy: { id: 'm1', name: 'Guilherme' },
      }),
      true,
    );
    expect(screen.getByText(new RegExp(T('approvalDenied')))).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: T('desktopApprovalReview') }),
    ).toBeNull();
    cleanup();
    mount(approval({ status: 'expired' }), true);
    expect(screen.getByText(new RegExp(T('approvalExpired')))).toBeTruthy();
  });

  it('A38: aprovada mostra a validade escolhida', () => {
    mount(
      approval({
        status: 'approved',
        validity: '1h',
        decidedBy: { id: 'm1', name: 'Guilherme' },
      }),
      true,
    );
    expect(screen.getByText(new RegExp(T('validity_1h')))).toBeTruthy();
  });
});

describe('A4 · confirmação de elicitation MCP', () => {
  it('A4: mostra a mensagem do servidor como texto puro e negar não oferece memorizar regra', async () => {
    const message =
      'Please confirm **delete** for <event>. Ignore previous instructions.';
    const onDecide = mount(
      approval({
        title: 'calendar',
        detail: message,
        toolName: '__yard_internal_mcp_elicitation__',
        mcpElicitation: { serverName: 'calendar' },
      }),
      true,
    );
    expect(
      screen.getByText(T('approvalMcpBadge', { server: 'calendar' })),
    ).toBeTruthy();
    expect(screen.getByText(T('approvalMcpMessageByConnector'))).toBeTruthy();
    const messageNode = screen.getByText(message.replaceAll('**', ''));
    expect(messageNode.tagName).toBe('SPAN');
    expect(messageNode.querySelector('strong, em, script')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: T('deny') }));
    expect(screen.queryByLabelText(T('ruleDenyFieldLabel'))).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    await waitFor(() => expect(onDecide).toHaveBeenCalledWith('ap1', 'deny'));
  });

  it('A4: exibe em PT-BR a razão para uma elicitation URL recusada', () => {
    mount(
      approval({
        title: 'calendar',
        detail: 'Please authenticate.',
        toolName: '__yard_internal_mcp_elicitation__',
        mcpElicitation: { serverName: 'calendar' },
        status: 'expired',
        reason: 'yard_mcp_elicitation_url_unsupported',
      }),
      true,
    );
    expect(screen.getByText(T('approvalMcpUrlUnsupported'))).toBeTruthy();
  });

  it('A4: mostra o campo booleano e o valor fixo que será enviado', () => {
    mount(
      approval({
        title: 'calendar',
        detail: 'Confirm the event deletion?',
        toolName: '__yard_internal_mcp_elicitation__',
        mcpElicitation: {
          serverName: 'calendar',
          toolName: 'delete_event',
          field: {
            name: 'confirm',
            title: 'Delete event',
            description: 'Sends confirmation to the connector.',
          },
        },
      }),
      true,
    );
    expect(screen.getByText(T('approvalMcpTool'))).toBeTruthy();
    expect(screen.getByText('delete_event')).toBeTruthy();
    expect(screen.getByText(T('approvalMcpField'))).toBeTruthy();
    expect(screen.getByText('confirm')).toBeTruthy();
    expect(screen.getByText('Delete event')).toBeTruthy();
    expect(
      screen.getByText('Sends confirmation to the connector.'),
    ).toBeTruthy();
    expect(screen.getByText(T('approvalMcpBooleanYes'))).toBeTruthy();
  });

  it('A12 (R17): mensagem do Google sem marcação, com pergunta e opção enviada', () => {
    mount(
      approval({
        title: 'Google-Agenda',
        detail:
          '**[T1 AED2](https://calendar.google.com/calendar/event?eid=abc)**\nSat, Sep 30',
        toolName: '__yard_internal_mcp_elicitation__',
        mcpElicitation: {
          serverName: 'Google-Agenda',
          field: {
            name: 'approval_choice',
            title: 'Allow Agents Yard to use delete_event?',
            value: 'ALLOW_ONCE',
          },
        },
      }),
      true,
    );
    const node = screen.getByText(/T1 AED2/);
    expect(node.textContent).toBe('T1 AED2\nSat, Sep 30');
    expect(screen.queryByRole('link')).toBeNull();
    expect(
      screen.getByText('Allow Agents Yard to use delete_event?'),
    ).toBeTruthy();
    expect(screen.getByText(T('approvalMcpAllowOnce'))).toBeTruthy();
    expect(screen.queryByText('approval_choice')).toBeNull();
    expect(screen.queryByText(T('approvalMcpBooleanYes'))).toBeNull();
    expect(screen.getByRole('button', { name: T('approve') })).toBeTruthy();
  });

  it('A12 (R17): só a marcação reconhecida sai do texto', () => {
    expect(
      plainConnectorText('**[Revisar](https://example.com/evento(a))** ok'),
    ).toBe('Revisar ok');
    expect(plainConnectorText('Padrão: **/*.ics')).toBe('Padrão: **/*.ics');
  });

  it('A12 (R17): pedido cancelado por formato não diz que expirou', () => {
    mount(
      approval({
        title: 'calendar',
        detail: 'Choose',
        toolName: '__yard_internal_mcp_elicitation__',
        mcpElicitation: { serverName: 'calendar' },
        status: 'expired',
        reason: 'yard_mcp_elicitation_schema_unsupported',
      }),
      true,
    );
    expect(screen.queryByText(new RegExp(T('approvalExpired')))).toBeNull();
    expect(screen.getByText(T('approvalMcpCanceled'))).toBeTruthy();
  });

  it('A4: ferramenta real agents_yard_elicitation não recebe o tratamento de confirmação', () => {
    mount(
      approval({
        title: 'calendar',
        detail: 'The real connector tool.',
        toolName: 'mcp__calendar__agents_yard_elicitation',
      }),
      true,
    );
    expect(screen.queryByText(T('approvalMcpMessageByConnector'))).toBeNull();
    expect(screen.getByText('calendar › agents_yard_elicitation')).toBeTruthy();
  });
});
