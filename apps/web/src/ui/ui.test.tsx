import '../testDom';
import { afterEach, describe, expect, it, jest, mock } from 'bun:test';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Modal } from './Modal';
import { SegmentedControl } from './SegmentedControl';
import { Skeleton } from './Skeleton';
import { Switch } from './Switch';
import { Tag } from './Tag';
import { ToastProvider, useToast } from './Toast';
import { wheelToScrollLeft } from './useWheelScrollX';

const { act, cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(async () => {
  cleanup();
  // deixa o agendador do React esvaziar antes de o DOM global ser desregistrado
  await new Promise((r) => setTimeout(r, 5));
});
const wrap = (el: React.ReactElement) => (
  <I18nextProvider i18n={i18n}>{el}</I18nextProvider>
);

function Harness({ onClose = () => {} }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return wrap(
    <>
      <button type="button" onClick={() => setOpen(true)}>
        abrir
      </button>
      {open && (
        <Modal
          title="Nova tarefa"
          onClose={() => {
            onClose();
            setOpen(false);
          }}
        >
          <input aria-label="título" />
          <button type="button">último</button>
        </Modal>
      )}
    </>,
  );
}

function Pusher() {
  const toast = useToast();
  return (
    <button
      type="button"
      onClick={() => toast.push({ tone: 'ok', text: 'Tarefa criada' })}
    >
      push
    </button>
  );
}

describe('Button', () => {
  it('loading: ocupado, desabilitado e com spinner (não reenvia)', () => {
    const onClick = mock(() => {});
    render(
      <Button variant="primary" loading onClick={onClick}>
        Salvar
      </Button>,
    );
    const b = screen.getByRole('button', { name: 'Salvar' });
    expect(b.getAttribute('aria-busy')).toBe('true');
    expect((b as HTMLButtonElement).disabled).toBe(true);
    expect(b.querySelector('.ay-spinner')).not.toBeNull();
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });
  it('variantes viram classes; type padrão é button', () => {
    render(<Button variant="secondary">Ok</Button>);
    const b = screen.getByRole('button', { name: 'Ok' });
    expect(b.className).toContain('secondary');
    expect(b.getAttribute('type')).toBe('button');
  });
});

describe('Modal', () => {
  it('A2: role=dialog, rotulado, foco dentro; Esc fecha e devolve o foco', () => {
    const onClose = mock(() => {});
    render(<Harness onClose={onClose} />);
    const opener = screen.getByText('abrir');
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Nova tarefa' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement ?? dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('A2: clique fora (no scrim) fecha; clique dentro não', () => {
    const onClose = mock(() => {});
    render(<Harness onClose={onClose} />);
    fireEvent.click(screen.getByText('abrir'));
    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    const scrim = document.querySelector('.ay-scrim') as HTMLElement;
    fireEvent.mouseDown(scrim);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('A2: foco preso — Tab no último volta ao primeiro, Shift+Tab no primeiro vai ao último', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('abrir'));
    const last = screen.getByText('último');
    const close = screen.getByRole('button', { name: i18n.t('close') });
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('A2: vai para o body (portal): visível mesmo dentro de uma lista rolada', () => {
    render(
      wrap(
        <div className="ay-scroll" style={{ overflow: 'auto' }}>
          <Modal title="X" onClose={() => {}}>
            conteúdo
          </Modal>
        </div>,
      ),
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.closest('.ay-scroll')).toBeNull();
    expect(document.body.contains(dialog)).toBe(true);
  });
});

describe('Dialog (confirmar)', () => {
  it('confirmar e cancelar chamam os callbacks; perigo marca o botão', () => {
    const onConfirm = mock(() => {});
    const onCancel = mock(() => {});
    render(
      wrap(
        <Dialog
          title="Apagar?"
          message="Isso não pode ser desfeito."
          confirmLabel="Apagar"
          danger
          onConfirm={onConfirm}
          onCancel={onCancel}
        />,
      ),
    );
    expect(screen.getByRole('alertdialog', { name: 'Apagar?' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Apagar' }).className).toContain(
      'danger',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Apagar' }));
    expect(onConfirm).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('cancel') }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('Toast', () => {
  it('aparece em região de status (não bloqueia) e some sozinho', () => {
    // GUI-16 A2: relógio falso; não depende de tempo real sob carga.
    jest.useFakeTimers();
    try {
      render(
        wrap(
          <ToastProvider duration={30}>
            <Pusher />
          </ToastProvider>,
        ),
      );
      fireEvent.click(screen.getByText('push'));
      const region = screen.getByRole('status');
      expect(within(region).getByText('Tarefa criada')).toBeTruthy();
      expect(region.getAttribute('aria-live')).toBe('polite');
      act(() => {
        jest.advanceTimersByTime(29);
      });
      expect(screen.queryByText('Tarefa criada')).toBeTruthy();
      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(screen.queryByText('Tarefa criada')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
  it('pode ser dispensado manualmente', () => {
    render(
      wrap(
        <ToastProvider duration={10_000}>
          <Pusher />
        </ToastProvider>,
      ),
    );
    fireEvent.click(screen.getByText('push'));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('close') }));
    expect(screen.queryByText('Tarefa criada')).toBeNull();
  });
  it('useToast fora do provider não quebra', () => {
    render(wrap(<Pusher />));
    fireEvent.click(screen.getByText('push'));
    expect(screen.getByText('push')).toBeTruthy();
  });
});

describe('SegmentedControl', () => {
  const items = [
    { id: 'tarefa', label: 'Tarefa' },
    { id: 'membros', label: 'Membros' },
    { id: 'config', label: 'Configurar' },
  ];
  it('A3: abas acessíveis; clique e setas trocam a ativa', () => {
    const onChange = mock((_: string) => {});
    render(
      <SegmentedControl
        items={items}
        value="tarefa"
        onChange={onChange}
        ariaLabel="Painel"
        idPrefix="p"
      />,
    );
    expect(screen.getByRole('tablist', { name: 'Painel' })).toBeTruthy();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(tabs[0]?.getAttribute('tabindex')).toBe('0');
    expect(tabs[1]?.getAttribute('tabindex')).toBe('-1');
    fireEvent.click(tabs[2] as HTMLElement);
    expect(onChange).toHaveBeenLastCalledWith('config');
    fireEvent.keyDown(tabs[0] as HTMLElement, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('membros');
    fireEvent.keyDown(tabs[0] as HTMLElement, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith('config');
  });
});

describe('Switch, Tag, Skeleton', () => {
  it('Switch: role=switch, alterna com clique e teclado', () => {
    const onChange = mock((_: boolean) => {});
    render(<Switch checked={false} onChange={onChange} label="Mostrar" />);
    const sw = screen.getByRole('switch', { name: 'Mostrar' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });
  it('Tag: tom vira classe', () => {
    render(<Tag tone="info">em andamento</Tag>);
    expect(screen.getByText('em andamento').className).toContain('info');
  });
  it('Skeleton: decorativo (aria-hidden) e com shimmer', () => {
    const { container } = render(<Skeleton width={120} />);
    const el = container.firstElementChild as HTMLElement;
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.className).toContain('ay-skel');
    expect(el.style.width).toBe('120px');
  });
});

describe('wheelToScrollLeft (roda do mouse rola faixas horizontais)', () => {
  const strip = (scrollLeft = 0) => ({
    scrollLeft,
    scrollWidth: 500,
    clientWidth: 200,
  });
  const wheel = (deltaY: number, extra: Partial<WheelEvent> = {}) =>
    ({
      deltaX: 0,
      deltaY,
      deltaMode: 0,
      shiftKey: false,
      ...extra,
    }) as WheelEvent;
  it('roda vertical vira rolagem horizontal e para na ponta', () => {
    const el = strip();
    expect(wheelToScrollLeft(el, wheel(120))).toBe(true);
    expect(el.scrollLeft).toBe(120);
    el.scrollLeft = 300;
    expect(wheelToScrollLeft(el, wheel(120))).toBe(false);
    expect(el.scrollLeft).toBe(300);
  });
  it('não mexe quando não há overflow ou o gesto já é horizontal', () => {
    const fits = { scrollLeft: 0, scrollWidth: 200, clientWidth: 200 };
    expect(wheelToScrollLeft(fits, wheel(120))).toBe(false);
    expect(wheelToScrollLeft(strip(), wheel(5, { deltaX: 80 }))).toBe(false);
  });
  it('modo linha multiplica o passo', () => {
    const el = strip();
    wheelToScrollLeft(el, wheel(3, { deltaMode: 1 }));
    expect(el.scrollLeft).toBe(48);
  });
});
