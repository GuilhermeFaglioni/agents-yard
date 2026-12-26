import './../testDom';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  applyTheme,
  readTheme,
  readThemePref,
  resolveTheme,
  THEME_EVENT,
  watchSystemTheme,
} from './theme';

/** GUI-35 · tema do sistema como padrão (DESIGN.md, Layout). */
let dark = false;
const listeners = new Set<() => void>();
const realMatchMedia = window.matchMedia;

beforeEach(() => {
  localStorage.clear();
  dark = false;
  listeners.clear();
  window.matchMedia = ((query: string) => ({
    matches: query.includes('dark') ? dark : false,
    media: query,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  window.matchMedia = realMatchMedia;
});

describe('tema do sistema', () => {
  it('sem escolha salva, a preferência é "system" e segue o sistema', () => {
    expect(readThemePref()).toBe('system');
    expect(readTheme()).toBe('light');
    dark = true;
    expect(readTheme()).toBe('dark');
  });

  it('escolha explícita vence o sistema e fica salva', () => {
    dark = true;
    applyTheme('light');
    expect(readThemePref()).toBe('light');
    expect(readTheme()).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('voltar para "system" apaga a escolha e aplica o tema do sistema', () => {
    applyTheme('dark');
    applyTheme('system');
    expect(readThemePref()).toBe('system');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.dataset.themePref).toBe('system');
  });

  it('valor antigo inválido no armazenamento vira "system"', () => {
    localStorage.setItem('ay-theme', 'sepia');
    expect(readThemePref()).toBe('system');
  });

  it('resolveTheme só consulta o sistema quando a preferência é "system"', () => {
    dark = true;
    expect(resolveTheme('system')).toBe('dark');
    expect(resolveTheme('light')).toBe('light');
  });

  it('com "system", a troca do sistema reaplica o tema e avisa as telas', () => {
    applyTheme('system');
    let events = 0;
    const onEvent = () => events++;
    window.addEventListener(THEME_EVENT, onEvent);
    const stop = watchSystemTheme();
    dark = true;
    for (const fn of listeners) fn();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(events).toBe(1);
    applyTheme('light');
    for (const fn of listeners) fn();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(events).toBe(1);
    stop();
    window.removeEventListener(THEME_EVENT, onEvent);
  });
});
