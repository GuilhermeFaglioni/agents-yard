import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pngSize } from '../../scripts/check-dist';
import { pwaManifest } from './manifest';

const web = join(import.meta.dir, '..', '..');

describe('manifest da PWA (spec passo-12/16)', () => {
  it('A1: o manifest tem identidade, escopo, exibição e cores dos tokens', () => {
    expect(pwaManifest).toMatchObject({
      id: '/',
      name: 'Agents Yard',
      short_name: 'Agents Yard',
      lang: 'pt-BR',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      theme_color: '#f4f7fb',
      background_color: '#f4f7fb',
    });
    expect(pwaManifest.description.length).toBeGreaterThan(10);
    expect(pwaManifest.short_name.length).toBeLessThanOrEqual(12);
  });

  it('A1: ícones 192 e 512 PNG e maskable 512, sem o SVG da logo antiga (passo-15/03 A1)', () => {
    const icons = pwaManifest.icons;
    expect(icons).toContainEqual({
      src: '/icon-192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    });
    expect(icons).toContainEqual({
      src: '/icon-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    });
    expect(icons).toContainEqual({
      src: '/icon-maskable-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    });
    expect(JSON.stringify(icons)).not.toContain('icon.svg');
  });

  it('A1: os PNG em public/ têm as dimensões declaradas (e o apple-touch-icon 180)', () => {
    const declared = [
      ...pwaManifest.icons.filter((i) => i.type === 'image/png'),
      { src: '/apple-touch-icon.png', sizes: '180x180' },
      { src: '/favicon.png', sizes: '64x64' },
      { src: '/logo.png', sizes: '160x160' },
    ];
    for (const icon of declared) {
      const bytes = readFileSync(join(web, 'public', icon.src));
      const size = pngSize(new Uint8Array(bytes));
      expect([icon.src, size && `${size.width}x${size.height}`]).toEqual([
        icon.src,
        icon.sizes,
      ]);
    }
  });

  it('A1: index.html traz ícone da Tela de Início, theme-color claro/escuro e descrição', () => {
    const html = readFileSync(join(web, 'index.html'), 'utf8');
    expect(html).toContain(
      '<link rel="apple-touch-icon" href="/apple-touch-icon.png"',
    );
    expect(html).toMatch(
      /<meta name="theme-color" content="#f4f7fb" media="\(prefers-color-scheme: light\)"/,
    );
    expect(html).toMatch(
      /<meta name="theme-color" content="#10161f" media="\(prefers-color-scheme: dark\)"/,
    );
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="apple-mobile-web-app-title"');
    expect(html).toContain('<meta name="description"');
    expect(html).toContain('<link rel="icon" href="/favicon.png"');
    expect(html).not.toContain('icon.svg');
  });
});
