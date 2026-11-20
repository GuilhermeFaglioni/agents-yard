import { describe, expect, it } from 'bun:test';
import { connectorCatalog } from './catalog';

describe('connector catalog', () => {
  it('provides typed localized public presets with stable unique keys', () => {
    expect(new Set(connectorCatalog.map((entry) => entry.key)).size).toBe(
      connectorCatalog.length,
    );
    const keys = connectorCatalog.map((entry) => entry.key);
    for (const key of [
      'gh',
      'glab',
      'vercel',
      'supabase',
      'stripe',
      'fly',
      'github-mcp',
      'linear-mcp',
      'context7-mcp',
      'playwright-mcp',
    ])
      expect(keys).toContain(key);
    for (const entry of connectorCatalog) {
      expect(entry.name['pt-BR']).toBeTruthy();
      expect(entry.name['en-US']).toBeTruthy();
      expect(entry.docsUrl.startsWith('https://')).toBe(true);
    }
  });
});
