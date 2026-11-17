import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDist } from '../scripts/check-dist';

const dirs: string[] = [];
const dist = (files: Record<string, string>) => {
  const d = mkdtempSync(join(tmpdir(), 'dist-'));
  dirs.push(d);
  mkdirSync(join(d, 'assets'));
  for (const [f, c] of Object.entries(files)) writeFileSync(join(d, f), c);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('checkDist (roda ao fim de bun run build)', () => {
  it('A8: bundle limpo com sw.js passa', () => {
    expect(checkDist(dist({ 'sw.js': '', 'assets/a.css': 'a{}' }))).toEqual([]);
  });
  it('A8: Google Fonts no bundle falha', () => {
    expect(
      checkDist(
        dist({
          'sw.js': '',
          'assets/a.css': '@import "https://fonts.googleapis.com/x"',
        }),
      ),
    ).toHaveLength(1);
  });
  it('A8: sem sw.js falha', () => {
    expect(checkDist(dist({ 'assets/a.css': '' }))).toHaveLength(1);
  });
  it('dist ausente é erro, não pulo silencioso', () => {
    expect(checkDist('/nao/existe')).toHaveLength(1);
  });
});
