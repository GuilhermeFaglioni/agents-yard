import { ApiError } from '../chat/api';
import type { FileEntry, FileRoot } from '../chat/types';
import { encodeBase64 } from './model';

const key = (r: FileRoot) =>
  r.kind === 'workspace' ? 'workspace' : `${r.kind}:${r.id}`;
const b64 = (s: string) => encodeBase64(new TextEncoder().encode(s));

type Node = {
  content?: string;
  size?: number;
  modifiedAt: string;
  dir: boolean;
};

/** Sistema de arquivos falso em memória (`bun run dev` com VITE_FAKE=1 e testes). Mesmo contrato das rotas /files. */
export function createFakeFiles(opts: { offline?: boolean } = {}) {
  const state = { offline: opts.offline ?? false };
  const fs = new Map<string, Map<string, Node>>();
  const tree = (r: FileRoot) => {
    const existing = fs.get(key(r));
    if (existing) return existing;
    const t = new Map<string, Node>();
    fs.set(key(r), t);
    return t;
  };
  const now = () => new Date().toISOString();
  const put = (r: FileRoot, path: string, content: string) =>
    tree(r).set(path, {
      content: b64(content),
      size: content.length,
      modifiedAt: now(),
      dir: false,
    });
  const dir = (r: FileRoot, path: string) =>
    tree(r).set(path, { modifiedAt: now(), dir: true });
  const guard = () => {
    if (state.offline) throw new ApiError(503, 'machine_offline');
  };
  const ws: FileRoot = { kind: 'workspace' };
  dir(ws, 'docs');
  put(ws, 'docs/spec.md', '# Especificação\n\nTexto **forte**.');
  dir(ws, 'assets');
  tree(ws).set('assets/logo.png', {
    content: 'iVBORw0KGgo=',
    size: 8,
    modifiedAt: now(),
    dir: false,
  });
  put(ws, 'README.md', '# Leia-me\n\nolá');
  put(ws, 'notas.txt', 'linha 1\nlinha 2');
  tree(ws).set('build.zip', {
    content: 'AAAA',
    size: 3,
    modifiedAt: now(),
    dir: false,
  });
  dir(ws, '.git');
  put(ws, '.git/HEAD', 'ref: refs/heads/main');
  dir(ws, 'node_modules');
  dir(ws, '.cache');
  put({ kind: 'team', id: 'tm1' }, 'plano.md', '# Plano do time');
  put({ kind: 'agent', id: 'a1' }, 'anotacoes.md', '# Notas do Yardie');

  const parentOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
  const calls = { list: 0 };
  return {
    state,
    calls,
    api: {
      listFiles: async (
        _o: string,
        r: FileRoot,
        path: string,
      ): Promise<FileEntry[]> => {
        guard();
        calls.list++;
        return [...tree(r)]
          .filter(([p]) => parentOf(p) === path)
          .map(([p, n]) => ({
            name: p.slice(p.lastIndexOf('/') + 1),
            kind: n.dir ? ('directory' as const) : ('file' as const),
            size: n.size ?? 0,
            modifiedAt: n.modifiedAt,
          }));
      },
      readFile: async (_o: string, r: FileRoot, path: string) => {
        guard();
        const n = tree(r).get(path);
        if (!n || n.dir) throw new ApiError(404, 'not_found');
        return { contentBase64: n.content ?? '', size: n.size ?? 0 };
      },
      writeFile: async (
        _o: string,
        r: FileRoot,
        path: string,
        contentBase64: string,
      ) => {
        guard();
        tree(r).set(path, {
          content: contentBase64,
          size: contentBase64.length,
          modifiedAt: now(),
          dir: false,
        });
      },
      createDirectory: async (_o: string, r: FileRoot, path: string) => {
        guard();
        dir(r, path);
      },
      moveFile: async (_o: string, r: FileRoot, from: string, to: string) => {
        guard();
        for (const [p, n] of [...tree(r)]) {
          if (p === from || p.startsWith(`${from}/`)) {
            tree(r).delete(p);
            tree(r).set(to + p.slice(from.length), n);
          }
        }
      },
      deleteFile: async (_o: string, r: FileRoot, path: string) => {
        guard();
        for (const p of [...tree(r).keys()])
          if (p === path || p.startsWith(`${path}/`)) tree(r).delete(p);
      },
    },
  };
}
