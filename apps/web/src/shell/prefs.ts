/** Preferências de layout por usuário (localStorage); falhas de armazenamento não quebram a tela. */
const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* armazenamento indisponível: segue sem persistir */
  }
};

export const panelOpenKey = (userId: string) => `ay-panel-open:${userId}`;
export const panelTabKey = (userId: string, page: string) =>
  `ay-panel-tab:${userId}:${page}`;
export const railKey = (userId: string) => `ay-rail:${userId}`;
export const sectionKey = (userId: string, id: string) =>
  `ay-sec:${userId}:${id}`;

export function readBool(key: string, fallback: boolean): boolean {
  const v = read(key);
  return v === null ? fallback : v === '1';
}
export const writeBool = (key: string, value: boolean) =>
  write(key, value ? '1' : '0');
export const readString = read;
export const writeString = write;
