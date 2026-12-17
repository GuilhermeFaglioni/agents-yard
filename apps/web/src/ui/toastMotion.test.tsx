// Passo 12 · 08 (GUI-23) A6: o toast anima a saída sem mudar o tempo total visível.
import '../testDom';
import { afterEach, describe, expect, it, jest } from 'bun:test';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { TOAST_EXIT_MS, ToastProvider, useToast } from './Toast';

const { act, cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(async () => {
  cleanup();
  await new Promise((r) => setTimeout(r, 5));
});

function Pusher() {
  const toast = useToast();
  return (
    <button
      type="button"
      onClick={() => toast.push({ tone: 'ok', text: 'Salvo' })}
    >
      push
    </button>
  );
}

describe('Toast com saída animada', () => {
  it('A6: ganha leaving TOAST_EXIT_MS antes do fim e sai do DOM no tempo de sempre', () => {
    expect(TOAST_EXIT_MS).toBeGreaterThan(0);
    expect(TOAST_EXIT_MS).toBeLessThanOrEqual(300);
    jest.useFakeTimers();
    try {
      render(
        <I18nextProvider i18n={i18n}>
          <ToastProvider duration={1000}>
            <Pusher />
          </ToastProvider>
        </I18nextProvider>,
      );
      fireEvent.click(screen.getByText('push'));
      const toast = () => screen.queryByText('Salvo')?.closest('.ay-toast');
      act(() => {
        jest.advanceTimersByTime(1000 - TOAST_EXIT_MS - 1);
      });
      expect(toast()?.classList.contains('leaving')).toBe(false);
      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(toast()?.classList.contains('leaving')).toBe(true);
      act(() => {
        jest.advanceTimersByTime(TOAST_EXIT_MS - 1);
      });
      expect(toast()).toBeTruthy();
      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(toast()).toBeFalsy();
    } finally {
      jest.useRealTimers();
    }
  });
});
