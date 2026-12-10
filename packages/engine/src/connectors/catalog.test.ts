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
    ])
      expect(keys).toContain(key);
    expect(keys).not.toContain('playwright-mcp'); // passo 10 A31: o navegador do agente substitui o preset
    for (const entry of connectorCatalog) {
      expect(entry.name['pt-BR']).toBeTruthy();
      expect(entry.name['en-US']).toBeTruthy();
      expect(entry.docsUrl.startsWith('https://')).toBe(true);
    }
  });

  it('keeps Linux install guidance and optional CLI credentials accurate', () => {
    const gh = connectorCatalog.find((entry) => entry.key === 'gh');
    const supabase = connectorCatalog.find((entry) => entry.key === 'supabase');
    const stripe = connectorCatalog.find((entry) => entry.key === 'stripe');
    const fly = connectorCatalog.find((entry) => entry.key === 'fly');
    expect(gh?.kind).toBe('cli');
    if (gh?.kind === 'cli')
      expect(gh.install.linux).not.toBe('sudo apt install gh');
    expect(supabase?.kind).toBe('cli');
    if (supabase?.kind === 'cli')
      expect(supabase.install.linux).not.toContain('brew');
    expect(stripe?.kind).toBe('cli');
    if (stripe?.kind === 'cli') {
      expect(stripe.loginHint).toBe('stripe login');
      expect(stripe.envFields.map((field) => field.name)).toContain(
        'STRIPE_API_KEY',
      );
      expect(
        stripe.envFields.find((field) => field.name === 'STRIPE_API_KEY')
          ?.optional,
      ).toBe(true);
    }
    expect(fly?.kind).toBe('cli');
    if (fly?.kind === 'cli') {
      expect(fly.loginHint).toBe('fly auth login');
      expect(fly.envFields.map((field) => field.name)).toContain(
        'FLY_API_TOKEN',
      );
      expect(
        fly.envFields.find((field) => field.name === 'FLY_API_TOKEN')?.optional,
      ).toBe(true);
    }
  });
});
