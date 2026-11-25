import { parseSkillMarkdown } from '@agents-yard/protocol';

export type ParsedSkillMd = {
  name: string;
  whenToUse: string;
  instructionsMarkdown: string;
};

/** Uses the same front matter parser as ZIP and directory imports. */
export function parseSkillMd(text: string): ParsedSkillMd | null {
  return parseSkillMarkdown(text);
}
