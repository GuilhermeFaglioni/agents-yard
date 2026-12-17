/** Tema aplicado (o que está na tela). */
export type Theme = 'dark' | 'light';
/** Escolha da pessoa: um tema fixo ou seguir o sistema (padrão). */
export type ThemePref = Theme | 'system';
/** Chave do tema no localStorage; exportada para o E2E fixar o tema antes de a página carregar. */
export const THEME_STORAGE_KEY = 'ay-theme';
const KEY = THEME_STORAGE_KEY;
const DARK_QUERY = '(prefers-color-scheme: dark)';
/** Disparado quando o tema aplicado muda (Configurações, botão do rodapé ou o sistema). */
export const THEME_EVENT = 'ay-theme-change';

function systemTheme(): Theme {
  try {
    return window.matchMedia?.(DARK_QUERY).matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function readThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function resolveTheme(pref: ThemePref): Theme {
  return pref === 'system' ? systemTheme() : pref;
}

/** Tema aplicado agora (preferência salva ou, sem ela, o do sistema). */
export function readTheme(): Theme {
  return resolveTheme(readThemePref());
}

export function applyTheme(pref: ThemePref) {
  const root = document.documentElement;
  root.dataset.theme = resolveTheme(pref);
  root.dataset.themePref = pref;
  try {
    if (pref === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* armazenamento indisponível: segue sem persistir */
  }
}

/** Acompanha a troca de tema do sistema enquanto a preferência for "system". Devolve o cancelamento. */
export function watchSystemTheme(): () => void {
  let mq: MediaQueryList | undefined;
  try {
    mq = window.matchMedia?.(DARK_QUERY);
  } catch {
    mq = undefined;
  }
  if (!mq?.addEventListener) return () => {};
  const onChange = () => {
    if (readThemePref() !== 'system') return;
    applyTheme('system');
    window.dispatchEvent(new Event(THEME_EVENT));
  };
  mq.addEventListener('change', onChange);
  return () => mq?.removeEventListener('change', onChange);
}
