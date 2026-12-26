import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { Logo } from './Logo';

const src = (f: string) => readFileSync(join(import.meta.dir, '..', f), 'utf8');

describe('logo nova (passo-15/03)', () => {
  it('A1: é a imagem da logo, decorativa (o nome já está ao lado)', () => {
    const html = renderToString(<Logo />);
    expect(html).toContain('src="/logo.png"');
    expect(html).toContain('alt=""');
    expect(html).toContain('class="ay-logo"');
  });

  it('A1: lateral, login e topo do celular usam o mesmo componente', () => {
    for (const file of [
      'shell/Sidebar.tsx',
      'shell/AppShell.tsx',
      'pages/LoginPage.tsx',
    ]) {
      expect([file, src(file).includes('<Logo />')]).toEqual([file, true]);
      expect([file, src(file).includes('className="ay-logo"')]).toEqual([
        file,
        false,
      ]);
    }
  });
});
