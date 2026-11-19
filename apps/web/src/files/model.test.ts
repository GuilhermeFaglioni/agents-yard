import { describe, expect, it } from 'bun:test';
import {
  baseName,
  decodeUtf8,
  encodeBase64,
  imageMime,
  isReadOnlyPath,
  joinPath,
  MAX_UPLOAD_BYTES,
  parentPath,
  parseRootParam,
  previewKind,
  rootParam,
  splitWorkspacePaths,
} from './model';

describe('caminhos e raízes', () => {
  it('serializa e lê o parâmetro de raiz', () => {
    expect(rootParam({ kind: 'workspace' })).toBe('workspace');
    expect(rootParam({ kind: 'team', id: 't1' })).toBe('team:t1');
    expect(parseRootParam('agent:a1')).toEqual({ kind: 'agent', id: 'a1' });
    expect(parseRootParam('workspace')).toEqual({ kind: 'workspace' });
    expect(parseRootParam('x:1')).toBeNull();
    expect(parseRootParam(undefined)).toBeNull();
  });
  it('junta, separa e nomeia caminhos relativos', () => {
    expect(joinPath('', 'a')).toBe('a');
    expect(joinPath('docs', 'a.md')).toBe('docs/a.md');
    expect(parentPath('docs/a.md')).toBe('docs');
    expect(parentPath('a.md')).toBe('');
    expect(baseName('docs/a.md')).toBe('a.md');
  });
  it('.git, node_modules e .cache (em qualquer nível) são somente leitura', () => {
    expect(isReadOnlyPath('.git')).toBe(true);
    expect(isReadOnlyPath('repo/node_modules/react/x.js')).toBe(true);
    expect(isReadOnlyPath('.cache/bun')).toBe(true);
    expect(isReadOnlyPath('docs/node_modules_notes.md')).toBe(false);
    expect(isReadOnlyPath('src/index.ts')).toBe(false);
  });
  it('classifica o preview e o limite de upload é 10 MiB', () => {
    expect(previewKind('a.md')).toBe('markdown');
    expect(previewKind('LOGO.PNG')).toBe('image');
    expect(previewKind('a.svg')).toBe('image');
    expect(previewKind('notas.txt')).toBe('text');
    expect(previewKind('package.json')).toBe('text');
    expect(previewKind('build.zip')).toBe('binary');
    expect(imageMime('a.jpg')).toBe('image/jpeg');
    expect(imageMime('a.png')).toBe('image/png');
    expect(MAX_UPLOAD_BYTES).toBe(10 * 1024 * 1024);
  });
  it('base64 faz ida e volta com UTF-8', () => {
    const b64 = encodeBase64(new TextEncoder().encode('olá ✓'));
    expect(decodeUtf8(b64)).toBe('olá ✓');
  });
});

describe('links de caminho do workspace em mensagens', () => {
  const paths = (t: string) =>
    splitWorkspacePaths(t).flatMap((p) => ('path' in p ? [p.path] : []));
  it('reconhece workspace/… e normaliza para o caminho relativo', () => {
    expect(paths('salvei em workspace/docs/spec.md ok')).toEqual([
      'docs/spec.md',
    ]);
    expect(paths('veja `workspace/README.md`.')).toEqual(['README.md']);
    expect(paths('(workspace/a/b.txt), e workspace/c.md!')).toEqual([
      'a/b.txt',
      'c.md',
    ]);
  });
  it('reconhece caminho absoluto dentro do workspace da organização', () => {
    expect(
      paths('em /home/x/runner/orgs/o1/workspace/docs/a.md pronto'),
    ).toEqual(['docs/a.md']);
  });
  it('ignora URLs, outros prefixos e caminhos fora do workspace', () => {
    expect(paths('https://x.com/workspace/a.md')).toEqual([]);
    expect(paths('myworkspace/a.md')).toEqual([]);
    expect(paths('/etc/passwd e workspace/../x')).toEqual([]);
    expect(paths('workspace/')).toEqual([]);
  });
  it('preserva o texto ao redor', () => {
    const parts = splitWorkspacePaths('a workspace/x.md b');
    expect(parts.map((p) => p.text).join('')).toBe('a workspace/x.md b');
    expect(parts).toHaveLength(3);
  });
});
