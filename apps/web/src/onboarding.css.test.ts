import { describe, expect, it } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';

const path = `${import.meta.dir}/onboarding.css`;
const css = existsSync(path) ? readFileSync(path, 'utf8') : '';

describe('onboarding.css (GUI-27)', () => {
  it('A13: só tokens --ay-, sem hex, com movimento reduzido e importado no styles.css', () => {
    expect(css.length).toBeGreaterThan(0);
    expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(css.match(/rgba?\(/g) ?? []).toEqual([]);
    expect(css).toMatch(/var\(--ay-/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
    expect(css).not.toMatch(/backdrop-filter|linear-gradient/);
    for (const sel of [
      '.ay-tpl-grid',
      '.ay-tpl-card',
      '.ay-tpl-items',
      '.ay-guide',
      '.ay-guide-stop',
      '.ay-how',
    ])
      expect(css).toContain(sel);
    const styles = readFileSync(`${import.meta.dir}/styles.css`, 'utf8');
    expect(styles).toContain('@import "./onboarding.css";');
  });
});
