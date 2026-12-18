export type ParsedSkillMarkdown = {
  name: string;
  whenToUse: string;
  instructionsMarkdown: string;
};

/** Parses the supported SKILL.md front matter shared by import and editor flows. */
export function parseSkillMarkdown(text: string): ParsedSkillMarkdown | null {
  const match = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)([\s\S]*)$/.exec(
    text,
  );
  if (!match) return null;
  const fields = new Map<string, string>();
  for (const line of (match[1] ?? '').split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const field = /^([a-z_]+):\s*(.*?)\s*$/.exec(line);
    if (!field) return null;
    const key = field[1];
    if (key !== 'name' && key !== 'description' && key !== 'when_to_use')
      return null;
    const normalizedKey = key === 'when_to_use' ? 'description' : key;
    if (fields.has(normalizedKey)) return null;
    let value = field[2]?.trim() ?? '';
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    )
      value = value.slice(1, -1);
    if (!value || /[\[\]{}&*!|>@`]/.test(value)) return null;
    fields.set(normalizedKey, value);
  }
  const name = fields.get('name');
  const whenToUse = fields.get('description');
  if (
    !name ||
    name.length > 200 ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) ||
    !whenToUse ||
    whenToUse.length > 2000
  )
    return null;
  return { name, whenToUse, instructionsMarkdown: match[2] ?? '' };
}
