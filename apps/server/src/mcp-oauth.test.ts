import { describe, expect, it } from 'bun:test';
import {
  discoverOAuth,
  createAuthorizationUrl,
  exchangeAuthorizationCode,
} from '@agents-yard/engine';

describe('MCP OAuth', () => {
  it('discovers, dynamically registers, uses PKCE S256 and exchanges a code against a fake server', async () => {
    const calls: Array<{ url: string; body?: Record<string, string> }> = [];
    let fakePort = 0;
    const fake = Bun.serve({
      port: 0,
      fetch: async (request) => {
        const url = new URL(request.url);
        if (url.pathname.includes('/.well-known/oauth-protected-resource'))
          return Response.json({
            authorization_servers: [`http://127.0.0.1:${fakePort}/issuer`],
          });
        if (url.pathname === '/.well-known/oauth-authorization-server/issuer')
          return Response.json({
            issuer: `http://127.0.0.1:${fakePort}/issuer`,
            authorization_endpoint: `http://127.0.0.1:${fakePort}/authorize`,
            token_endpoint: `http://127.0.0.1:${fakePort}/token`,
            registration_endpoint: `http://127.0.0.1:${fakePort}/register`,
          });
        const body =
          request.method === 'POST'
            ? Object.fromEntries(new URLSearchParams(await request.text()))
            : undefined;
        calls.push({ url: url.pathname, ...(body ? { body } : {}) });
        if (url.pathname === '/register')
          return Response.json({ client_id: 'fake-client' });
        if (url.pathname === '/register-public')
          return Response.json({ client_id: 'public-client' });
        if (url.pathname === '/token')
          return Response.json({
            access_token: 'access-secret',
            refresh_token: 'refresh-secret',
            expires_in: 3600,
          });
        return new Response('not found', { status: 404 });
      },
    });
    if (!fake.port) throw new Error('Fake OAuth server did not bind a port');
    fakePort = fake.port;
    try {
      const metadata = await discoverOAuth(`http://127.0.0.1:${fake.port}/mcp`);
      expect(metadata.authorizationEndpoint).toContain('/authorize');
      const result = await createAuthorizationUrl(
        metadata,
        `http://127.0.0.1:${fake.port}/callback`,
        'raw-state',
        'verifier-value',
      );
      expect(result.clientId).toBe('fake-client');
      const authorize = new URL(result.url);
      expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
      const token = await exchangeAuthorizationCode(metadata, {
        code: 'one-time-code',
        redirectUri: `http://127.0.0.1:${fake.port}/callback`,
        clientId: result.clientId,
        verifier: 'verifier-value',
      });
      expect(token.access_token).toBe('access-secret');
      const publicClient = await createAuthorizationUrl(
        {
          ...metadata,
          registrationEndpoint: `http://127.0.0.1:${fake.port}/register-public`,
        },
        `http://127.0.0.1:${fake.port}/callback`,
        'another-state',
        'another-verifier',
        { clientId: 'owner-client', clientSecret: 'owner-secret' },
      );
      expect(publicClient.clientId).toBe('public-client');
      expect(publicClient).not.toHaveProperty('clientSecret');
      const fallbackClient = await createAuthorizationUrl(
        {
          ...metadata,
          registrationEndpoint: `http://127.0.0.1:${fake.port}/register-unavailable`,
        },
        `http://127.0.0.1:${fake.port}/callback`,
        'fallback-state',
        'fallback-verifier',
        { clientId: 'owner-client', clientSecret: 'owner-secret' },
      );
      expect(fallbackClient.clientId).toBe('owner-client');
      expect(fallbackClient.clientSecret).toBe('owner-secret');
      await expect(
        createAuthorizationUrl(
          {
            ...metadata,
            registrationEndpoint: `http://127.0.0.1:${fake.port}/register-unavailable`,
          },
          `http://127.0.0.1:${fake.port}/callback`,
          'missing-client-state',
          'missing-client-verifier',
        ),
      ).rejects.toThrow('OAuth client registration required');
      expect(calls.map((call) => call.url)).toEqual([
        '/register',
        '/token',
        '/register-public',
        '/register-unavailable',
        '/register-unavailable',
      ]);
    } finally {
      fake.stop(true);
    }
  });
});
