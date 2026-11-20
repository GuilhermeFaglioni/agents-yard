import { describe, expect, it } from 'bun:test';
import { connectorCatalog } from './catalog';

describe('connector catalog', () => {
  it('provides typed localized public presets with stable unique keys', () => {
    expect(new Set(connectorCatalog.map((entry) => entry.key)).size).toBe(connectorCatalog.length);
    expect(connectorCatalog.map((entry) => entry.key)).toEqual(expect.arrayContaining([
      'gh', 'glab', 'vercel', 'supabase', 'stripe', 'fly',
      'github-mcp', 'linear-mcp', 'notion-mcp', 'sentry-mcp', 'context7-mcp', 'playwright-mcp',
    ]));
    for (const entry of connectorCatalog) {
      expect(entry.name['pt-BR']).toBeTruthy();
      expect(entry.name['en-US']).toBeTruthy();
      expect(entry.docsUrl.startsWith('https://')).toBe(true);
    }
  });
});
