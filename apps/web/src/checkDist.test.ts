import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDist, pngSize } from '../scripts/check-dist';

const dirs: string[] = [];
/** PNG mínimo: assinatura + cabeçalho IHDR (o check só lê as dimensões). */
function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  b.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  const v = new DataView(b.buffer);
  v.setUint32(16, width);
  v.setUint32(20, height);
  return b;
}
const manifest = {
  id: '/',
  name: 'Agents Yard',
  short_name: 'Agents Yard',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  theme_color: '#f4f7fb',
  background_color: '#f4f7fb',
  icons: [
    {
      src: '/icon-192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/icon-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/icon-maskable-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ],
};
const SW =
  'self.addEventListener("install",a);self.addEventListener("fetch",b);self.addEventListener("push",c);self.addEventListener("notificationclick",d);';
const HTML =
  '<html><head><link rel="manifest" href="/manifest.webmanifest"></head></html>';
function complete(): Record<string, string | Uint8Array> {
  return {
    'sw.js': SW,
    'index.html': HTML,
    'manifest.webmanifest': JSON.stringify(manifest),
    'icon-192.png': png(192, 192),
    'icon-512.png': png(512, 512),
    'icon-maskable-512.png': png(512, 512),
    'assets/a.css': 'a{}',
  };
}
const dist = (files: Record<string, string | Uint8Array>) => {
  const d = mkdtempSync(join(tmpdir(), 'dist-'));
  dirs.push(d);
  mkdirSync(join(d, 'assets'));
  for (const [f, c] of Object.entries(files)) writeFileSync(join(d, f), c);
  return d;
};
const without = (name: string) => {
  const files = complete();
  delete files[name];
  return files;
};
const withManifest = (patch: Record<string, unknown>) => ({
  ...complete(),
  'manifest.webmanifest': JSON.stringify({ ...manifest, ...patch }),
});
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('checkDist (roda ao fim de bun run build)', () => {
  it('A8: bundle limpo com sw.js passa', () => {
    expect(checkDist(dist(complete()))).toEqual([]);
  });
  it('A8: Google Fonts no bundle falha', () => {
    expect(
      checkDist(
        dist({
          ...complete(),
          'assets/a.css': '@import "https://fonts.googleapis.com/x"',
        }),
      ),
    ).toHaveLength(1);
  });
  it('A8: sem sw.js falha', () => {
    expect(checkDist(dist(without('sw.js')))).toContain(
      'sw.js ausente no build',
    );
  });
  it('dist ausente é erro, não pulo silencioso', () => {
    expect(checkDist('/nao/existe')).toHaveLength(1);
  });
});

describe('auditoria de instalação da PWA (spec passo-12/16)', () => {
  it('A2: lê as dimensões do cabeçalho PNG e recusa o que não é PNG', () => {
    expect(pngSize(png(192, 180))).toEqual({ width: 192, height: 180 });
    expect(pngSize(new TextEncoder().encode('<svg/>'))).toBeNull();
  });
  it('A2: sem manifest no dist falha', () => {
    expect(checkDist(dist(without('manifest.webmanifest')))).toEqual([
      'manifest.webmanifest ausente no build',
    ]);
  });
  it('A2: index.html sem link do manifest falha', () => {
    expect(
      checkDist(dist({ ...complete(), 'index.html': '<html></html>' })),
    ).toEqual(['index.html sem <link rel="manifest">']);
  });
  for (const field of [
    'id',
    'name',
    'short_name',
    'start_url',
    'scope',
    'display',
    'theme_color',
    'background_color',
  ])
    it(`A2: manifest sem ${field} falha`, () => {
      expect(checkDist(dist(withManifest({ [field]: undefined })))).toEqual([
        `manifest sem ${field}`,
      ]);
    });
  it('A2: display fora de standalone/fullscreen/minimal-ui falha', () => {
    expect(checkDist(dist(withManifest({ display: 'browser' })))).toEqual([
      'manifest com display inválido para instalação: browser',
    ]);
  });
  it('A2: falta ícone PNG 192 ou 512', () => {
    const icons = manifest.icons.filter((i) => i.sizes !== '192x192');
    expect(checkDist(dist(withManifest({ icons })))).toEqual([
      'manifest sem ícone PNG 192x192',
    ]);
  });
  it('A2: falta ícone maskable', () => {
    const icons = manifest.icons.filter((i) => i.purpose !== 'maskable');
    expect(checkDist(dist(withManifest({ icons })))).toEqual([
      'manifest sem ícone maskable',
    ]);
  });
  it('A2: ícone declarado ausente no dist ou com tamanho diferente falha', () => {
    expect(checkDist(dist(without('icon-512.png')))).toEqual([
      'ícone ausente no build: /icon-512.png',
    ]);
    expect(
      checkDist(dist({ ...complete(), 'icon-192.png': png(180, 180) })),
    ).toEqual(['ícone /icon-192.png tem 180x180, declarado 192x192']);
  });
  for (const handler of ['fetch', 'push', 'notificationclick'])
    it(`A2: sw.js sem handler ${handler} falha`, () => {
      const sw = SW.replace(`"${handler}"`, '"x"');
      expect(checkDist(dist({ ...complete(), 'sw.js': sw }))).toEqual([
        `sw.js sem handler ${handler}`,
      ]);
    });
});
