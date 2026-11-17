export type MentionAgent = { id: string; name: string; handle: string };

/** Retorna o trecho `@consulta` imediatamente antes do cursor (início do texto ou após espaço). */
function mentionAt(text: string, caret: number) {
  const before = text.slice(0, caret);
  const match = /(^|\s)@([a-z0-9_]*)$/i.exec(before);
  if (!match) return null;
  const query = match[2] ?? '';
  return { start: caret - query.length - 1, query };
}

/** Agentes sugeridos para o `@` sob o cursor; `null` quando não há menção em curso. */
export function suggestMentions<T extends MentionAgent>(
  text: string,
  caret: number,
  agents: T[],
): T[] | null {
  const at = mentionAt(text, caret);
  if (!at) return null;
  const q = at.query.toLowerCase();
  return agents.filter(
    (a) =>
      a.handle.toLowerCase().startsWith(q) ||
      a.name.toLowerCase().startsWith(q),
  );
}

export function applyMention(text: string, caret: number, handle: string) {
  const at = mentionAt(text, caret);
  if (!at) return { text, caret };
  const inserted = `@${handle} `;
  return {
    text: text.slice(0, at.start) + inserted + text.slice(caret),
    caret: at.start + inserted.length,
  };
}

export type EnterResult =
  | { kind: 'insert'; text: string; caret: number }
  | { kind: 'send' }
  | { kind: 'newline' };

/** Decide o que Enter faz: escolher sugestão, enviar, ou (com Shift) quebrar linha. */
export function pressEnter(input: {
  text: string;
  caret: number;
  agents: MentionAgent[];
  shift: boolean;
  active: number;
}): EnterResult {
  if (input.shift) return { kind: 'newline' };
  const list = suggestMentions(input.text, input.caret, input.agents);
  const pick = list?.[input.active];
  if (pick)
    return {
      kind: 'insert',
      ...applyMention(input.text, input.caret, pick.handle),
    };
  return { kind: 'send' };
}

export type AutocompleteKeyResult =
  | { kind: 'move'; active: number }
  | { kind: 'dismiss' }
  | { kind: 'pick' }
  | { kind: 'none' };

/** Teclas da lista de sugestões: ↑ ↓ circulam, Esc fecha, Tab escolhe; Enter fica com `pressEnter`. */
export function autocompleteKey(input: {
  key: string;
  open: boolean;
  count: number;
  active: number;
}): AutocompleteKeyResult {
  if (!input.open || input.count === 0) return { kind: 'none' };
  switch (input.key) {
    case 'ArrowDown':
      return { kind: 'move', active: (input.active + 1) % input.count };
    case 'ArrowUp':
      return {
        kind: 'move',
        active: (input.active - 1 + input.count) % input.count,
      };
    case 'Escape':
      return { kind: 'dismiss' };
    case 'Tab':
      return { kind: 'pick' };
    default:
      return { kind: 'none' };
  }
}
