export type ParsedSkillMd = {
  name: string;
  whenToUse: string;
  instructionsMarkdown: string;
};

const unquote = (v: string) =>
  v
    .trim()
    .replace(/^(["'])(.*)\1$/s, '$2')
    .trim();

/** Extrai `name`, `description`/`when_to_use` do frontmatter e o corpo; sem os dois campos, `null`. */
export function parseSkillMd(text: string): ParsedSkillMd | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return null;
  const field = (key: string) => {
    const line = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(m[1] ?? '');
    return line ? unquote(line[1] ?? '') : '';
  };
  const name = field('name');
  const whenToUse = field('description') || field('when_to_use');
  return name && whenToUse
    ? { name, whenToUse, instructionsMarkdown: m[2] ?? '' }
    : null;
}
