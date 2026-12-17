import { describe, expect, it, mock } from 'bun:test';
import { createInstallPrompt } from './install';

const promptEvent = (outcome: 'accepted' | 'dismissed') => {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  const prompt = mock(async () => {});
  Object.assign(event, {
    prompt,
    userChoice: Promise.resolve({ outcome }),
  });
  return { event, prompt };
};

describe('instalar o app (spec passo-12/16, A12)', () => {
  it('A12: guarda o beforeinstallprompt, avisa quem escuta e mostra o pedido do navegador uma vez', async () => {
    const target = new EventTarget();
    const store = createInstallPrompt();
    const stop = store.listen(target);
    const seen = mock(() => {});
    store.subscribe(seen);
    expect(store.available()).toBe(false);
    const { event, prompt } = promptEvent('accepted');
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(store.available()).toBe(true);
    expect(seen).toHaveBeenCalled();
    expect(await store.prompt()).toBe('accepted');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(store.available()).toBe(false);
    expect(await store.prompt()).toBe('unavailable');
    stop();
  });

  it('A12: app instalado some com a oferta', () => {
    const target = new EventTarget();
    const store = createInstallPrompt();
    store.listen(target);
    target.dispatchEvent(promptEvent('dismissed').event);
    expect(store.available()).toBe(true);
    target.dispatchEvent(new Event('appinstalled'));
    expect(store.available()).toBe(false);
  });
});
