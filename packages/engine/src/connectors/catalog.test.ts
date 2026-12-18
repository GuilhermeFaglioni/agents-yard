import { describe, expect, it } from 'bun:test';
import {
  type ConnectorCategory,
  connectorCatalog,
  connectorCategories,
  presetSetup,
} from './catalog';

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

describe('connector catalog by category (passo 12 · 18)', () => {
  const byCategory = (category: ConnectorCategory) =>
    connectorCatalog.filter((entry) => entry.category === category);

  it('A1: every preset has a known category and source', () => {
    for (const entry of connectorCatalog) {
      expect(connectorCategories).toContain(entry.category);
      expect(['official', 'community']).toContain(entry.source);
      expect(entry.description['pt-BR']).toBeTruthy();
      expect(entry.description['en-US']).toBeTruthy();
    }
  });

  it('A2: covers every category, with at least 3 in the ones the owner asked for', () => {
    for (const category of connectorCategories)
      expect(byCategory(category).length).toBeGreaterThan(0);
    for (const category of [
      'productivity',
      'development',
      'calendar',
      'health',
      'communication',
    ] as const)
      expect(byCategory(category).length).toBeGreaterThanOrEqual(3);
    expect(connectorCatalog.length).toBeGreaterThanOrEqual(45);
  });

  it('A3: endpoints are https without secrets in the query, stdio uses npx/uvx', () => {
    for (const entry of connectorCatalog) {
      if (entry.kind !== 'mcp') continue;
      if (entry.transport === 'http') {
        expect(entry.url?.startsWith('https://')).toBe(true);
        expect(entry.url).not.toMatch(/[?&](key|token|api_?key)/i);
      } else {
        expect(['npx', 'uvx']).toContain(entry.command ?? '');
        for (const arg of entry.args ?? [])
          for (const field of entry.secretFields)
            expect(arg).not.toContain(field.name);
      }
      if (entry.source === 'community') expect(entry.oauthApp).toBeFalsy();
    }
  });

  it('A4: presetSetup tells what each preset still needs', () => {
    const setup = (key: string) => {
      const entry = connectorCatalog.find((item) => item.key === key);
      if (!entry) throw new Error(`missing ${key}`);
      return presetSetup(entry);
    };
    expect(setup('linear-mcp')).toBe('ready'); // OAuth com registro dinâmico
    expect(setup('deepwiki-mcp')).toBe('ready'); // sem autenticação
    expect(setup('context7-mcp')).toBe('ready'); // chave opcional
    expect(setup('hevy-mcp')).toBe('credentials');
    expect(setup('brave-search-mcp')).toBe('credentials');
    expect(setup('google-calendar-mcp')).toBe('oauth-app');
    expect(setup('slack-mcp')).toBe('oauth-app');
    expect(setup('garmin-mcp')).toBe('local-login');
    expect(setup('figma-mcp')).toBe('restricted');
    expect(setup('gh')).toBe('ready'); // login na máquina
    expect(setup('supabase')).toBe('credentials');
    for (const entry of connectorCatalog)
      if (presetSetup(entry) !== 'ready')
        expect(entry.setupNote?.['pt-BR'] ?? 'campos').toBeTruthy();
    const google = connectorCatalog.find(
      (entry) => entry.key === 'google-calendar-mcp',
    );
    if (google?.kind === 'mcp')
      expect(google.oauthScopes?.length).toBeGreaterThan(0);
  });
});
