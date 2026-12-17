/**
 * Oferta de instalação da PWA (spec passo-12/16, R13). O `beforeinstallprompt` chega cedo, antes de
 * Configurações abrir, então um guardião escuta desde o início (`main.tsx`) e a tela só lê.
 */
type PromptEvent = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export type InstallPromptStore = {
  listen(target: EventTarget): () => void;
  available(): boolean;
  subscribe(listener: () => void): () => void;
  /** Mostra o pedido do navegador (uma vez por evento). */
  prompt(): Promise<'accepted' | 'dismissed' | 'unavailable'>;
};

export function createInstallPrompt(): InstallPromptStore {
  let event: PromptEvent | null = null;
  const listeners = new Set<() => void>();
  const set = (next: PromptEvent | null) => {
    event = next;
    for (const l of listeners) l();
  };
  return {
    listen(target) {
      const onPrompt = (e: Event) => {
        e.preventDefault();
        set(e as PromptEvent);
      };
      const onInstalled = () => set(null);
      target.addEventListener('beforeinstallprompt', onPrompt);
      target.addEventListener('appinstalled', onInstalled);
      return () => {
        target.removeEventListener('beforeinstallprompt', onPrompt);
        target.removeEventListener('appinstalled', onInstalled);
      };
    },
    available: () => event !== null,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async prompt() {
      const current = event;
      if (!current) return 'unavailable';
      set(null);
      await current.prompt();
      return (await current.userChoice).outcome;
    },
  };
}

/** Guardião do app inteiro (ligado em `main.tsx`). */
export const installPrompt = createInstallPrompt();
