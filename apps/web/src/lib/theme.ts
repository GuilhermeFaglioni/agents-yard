export type Theme = 'dark' | 'light';
/** Chave do tema no localStorage; exportada para o E2E fixar o tema antes de a página carregar. */
export const THEME_STORAGE_KEY = 'ay-theme';
const KEY = THEME_STORAGE_KEY;
/** Disparado quando outra tela (Configurações) troca o tema, para o botão do rodapé acompanhar. */
export const THEME_EVENT = 'ay-theme-change';

export function readTheme(): Theme {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* armazenamento indisponível: segue sem persistir */
  }
}
