import { describe, expect, it } from 'bun:test';
import { parseSkillMd } from './skillMd';

describe('parseSkillMd', () => {
  it('lê name, description e o corpo em Markdown', () => {
    expect(
      parseSkillMd(
        '---\nname: revisao-pr\ndescription: Revisar PRs\n---\n# Passos\n1. Leia',
      ),
    ).toEqual({
      name: 'revisao-pr',
      whenToUse: 'Revisar PRs',
      instructionsMarkdown: '# Passos\n1. Leia',
    });
  });
  it('aceita when_to_use e aspas', () => {
    expect(
      parseSkillMd('---\nname: "x"\nwhen_to_use: \'Sempre\'\n---\n'),
    ).toEqual({ name: 'x', whenToUse: 'Sempre', instructionsMarkdown: '' });
  });
  it('sem frontmatter válido devolve null', () => {
    expect(parseSkillMd('# só texto')).toBeNull();
    expect(parseSkillMd('---\nname: a\n---\ncorpo')).toBeNull();
  });

  it('passo 9 03: editor parser requires a slug and rejects duplicate YAML fields', () => {
    expect(
      parseSkillMd('---\nname: Not A Slug\ndescription: Review\n---\nBody'),
    ).toBeNull();
    expect(
      parseSkillMd(
        '---\nname: first\nname: second\ndescription: Review\n---\nBody',
      ),
    ).toBeNull();
    expect(
      parseSkillMd(
        '---\nname: first\ndescription: Review\nunknown: value\n---\nBody',
      ),
    ).toBeNull();
  });
});
