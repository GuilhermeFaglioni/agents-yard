import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from './Markdown';

const html = (s: string) => renderToStaticMarkup(<Markdown text={s} />);

describe('Markdown do agente', () => {
  it('negrito, lista, código inline e bloco', () => {
    const out = html(
      '**1958**\n\n- **Copa:** Suécia\n- `x`\n\n```\nlet a = 1\n```',
    );
    expect(out).toContain('<strong>1958</strong>');
    expect(out).toContain('<ul>');
    expect(out).toContain('<li><strong>Copa:</strong> Suécia</li>');
    expect(out).toContain('<code>x</code>');
    expect(out).toContain('<pre>');
    expect(out).not.toContain('**');
  });
  it('tabela GFM', () => {
    expect(html('| a | b |\n|---|---|\n| 1 | 2 |')).toContain('<table>');
  });
  it('não renderiza HTML bruto', () => {
    const out = html('<script>alert(1)</script> <b>x</b>');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('<b>');
  });
  it('links abrem em nova aba com noopener', () => {
    const out = html('[a](https://x.com)');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
  });
  it('realça @menção', () => {
    expect(html('oi @revisor ok')).toContain('class="ay-mention">@revisor');
  });
});

// GUI-61 · A13: o link do rascunho que o bot manda abre na mesma aba; link externo segue em nova aba.
it('A13: link relativo abre na mesma aba e externo em nova aba', () => {
  const internal = html('[Leads](/workflows/drafts/d1)');
  expect(internal).toContain('href="/workflows/drafts/d1"');
  expect(internal).not.toContain('target="_blank"');
  const external = html('[site](https://example.com)');
  expect(external).toContain('target="_blank"');
  const protocolRelative = html('[x](//example.com)');
  expect(protocolRelative).toContain('target="_blank"');
});
