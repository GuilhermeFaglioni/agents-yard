import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { AgentAvatar } from './AgentAvatar';

describe('AgentAvatar', () => {
  it('A6: abaixo de 36 px o componente usa o indicador em ponto (ay-sm)', () => {
    const at = (size: number) =>
      renderToString(
        <AgentAvatar
          config={null}
          seed="a"
          state="running"
          size={size}
          label="x"
        />,
      );
    expect(at(24)).toContain('ay-avatar ay-sm');
    expect(at(36)).not.toContain('ay-sm');
  });

  it('A7: duas instâncias geram IDs de clipPath distintos, role="img" e o aria-label', () => {
    const html = renderToString(
      <div>
        <AgentAvatar
          config={null}
          seed="a"
          state="idle"
          size={48}
          label="Tita, ociosa"
        />
        <AgentAvatar
          config={null}
          seed="b"
          state="running"
          size={48}
          label="Bruno, executando"
        />
      </div>,
    );
    const ids = [...html.matchAll(/<clipPath id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBe(2);
    expect(ids[0]).not.toBe(ids[1]);
    for (const id of ids) expect(html).toContain(`clip-path="url(#${id})"`);
    expect(html.match(/role="img"/g)?.length).toBe(2);
    expect(html).toContain('aria-label="Tita, ociosa"');
    expect(html).toContain('aria-label="Bruno, executando"');
  });

  it('A7: a mesma árvore renderizada duas vezes dá o mesmo HTML (SSR estável)', () => {
    const el = (
      <AgentAvatar config={null} seed="a" state="idle" size={48} label="x" />
    );
    expect(renderToString(el)).toBe(renderToString(el));
  });
});

describe('CSS exportado', () => {
  it('A8: não contém fonts.googleapis.com', () => {
    const dir = join(import.meta.dir, '..', 'styles');
    const files = readdirSync(dir).filter((f) => f.endsWith('.css'));
    expect(files).toContain('styles.css');
    for (const f of files)
      expect(readFileSync(join(dir, f), 'utf8')).not.toContain(
        'fonts.googleapis.com',
      );
  });
});
