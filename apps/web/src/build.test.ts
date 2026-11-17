import { describe, expect, it } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('build', () => {
  it('A8: nem o código-fonte nem o bundle (se já gerado) referenciam fonts.googleapis.com', () => {
    const files = [
      join(root, 'index.html'),
      ...walk(join(root, 'src')).filter((f) => !f.endsWith('build.test.ts')),
      ...(existsSync(join(root, 'dist')) ? walk(join(root, 'dist')) : []),
    ];
    for (const f of files)
      expect([
        f,
        readFileSync(f, 'utf8').includes('fonts.googleapis.com'),
      ]).toEqual([f, false]);
  });

  it('A8: a PWA é configurada (manifest e service worker no build)', () => {
    const cfg = readFileSync(join(root, 'vite.config.ts'), 'utf8');
    expect(cfg).toContain('VitePWA');
    if (existsSync(join(root, 'dist')))
      expect(existsSync(join(root, 'dist/sw.js'))).toBe(true);
  });
});
