import { describe, expect, it } from 'bun:test';
import { skillDirectoryEntries } from './upload';

const file = (name: string, rel: string) => {
  const f = new File(['x'], name);
  Object.defineProperty(f, 'webkitRelativePath', { value: rel });
  return f;
};

describe('skillDirectoryEntries', () => {
  it('tira a pasta raiz escolhida, para SKILL.md ficar na raiz', () => {
    const entries = skillDirectoryEntries([
      file('SKILL.md', 'revisao/SKILL.md'),
      file('guide.md', 'revisao/ref/guide.md'),
    ]);
    expect(entries.map((e) => e.path)).toEqual(['SKILL.md', 'ref/guide.md']);
  });
  it('sem caminho relativo usa o nome do arquivo', () => {
    expect(
      skillDirectoryEntries([file('SKILL.md', '')]).map((e) => e.path),
    ).toEqual(['SKILL.md']);
  });
  it('ignora arquivos ocultos do sistema', () => {
    const entries = skillDirectoryEntries([
      file('SKILL.md', 'r/SKILL.md'),
      file('.DS_Store', 'r/.DS_Store'),
    ]);
    expect(entries).toHaveLength(1);
  });
});
