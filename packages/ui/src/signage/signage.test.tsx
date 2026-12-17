import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { RiskSignal, StopLine } from './index';

/** GUI-35 · linha de paradas e sinal de risco viram componentes partilhados (DESIGN.md, Components). */
describe('StopLine', () => {
  it('mostra o progresso, as paradas, o terminal e o marcador "aqui"', () => {
    const html = renderToString(<StopLine progress={40} />);
    expect(html).toContain('class="ay-line"');
    expect(html).toContain('data-state="active"');
    expect(html).toContain('--p:40');
    expect(html.match(/ay-line-stop/g)?.length).toBe(3);
    expect(html).toContain('ay-line-end');
    expect(html).toContain('ay-line-here');
    expect(html).toContain('aria-hidden="true"');
  });
  it('limita o progresso entre 0 e 100 e marca o terminal quando entregue', () => {
    expect(renderToString(<StopLine progress={140} />)).toContain('--p:100');
    expect(renderToString(<StopLine progress={-3} />)).toContain('--p:0');
    expect(renderToString(<StopLine progress={60} done />)).toContain(
      'data-state="done"',
    );
  });
  it('aceita paradas próprias', () => {
    const html = renderToString(<StopLine progress={10} stops={[50]} />);
    expect(html.match(/ay-line-stop/g)?.length).toBe(1);
    expect(html).toContain('left:50%');
  });
});

describe('RiskSignal', () => {
  it('leva o risco em data-risk, o ícone e o rótulo (nunca só cor)', () => {
    const html = renderToString(
      <RiskSignal risk="high" label="Alto" icon={<svg data-i="" />} />,
    );
    expect(html).toContain('class="ay-risk"');
    expect(html).toContain('data-risk="high"');
    expect(html).toContain('data-i');
    expect(html).toContain('Alto');
  });
});

describe('estilos partilhados', () => {
  it('signage.css define .ay-line e .ay-risk e entra pela entrada de estilos', () => {
    const dir = join(import.meta.dir, '..', 'styles');
    const css = readFileSync(join(dir, 'signage.css'), 'utf8');
    for (const sel of [
      '.ay-line {',
      '.ay-line-here',
      '.ay-risk {',
      '[data-risk="high"]',
    ])
      expect(css).toContain(sel);
    expect(readFileSync(join(dir, 'styles.css'), 'utf8')).toContain(
      '@import "./signage.css";',
    );
  });
});
