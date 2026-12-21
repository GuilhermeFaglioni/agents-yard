import { describe, expect, it } from 'bun:test';
import {
  createAuthorizationUrl,
  discoverOAuth,
  exchangeAuthorizationCode,
  refreshOAuthToken,
} from '@agents-yard/engine';

describe('MCP OAuth', () => {
  it('discovers, dynamically registers, uses PKCE S256 and exchanges a code against a fake server', async () => {
    const calls: Array<{
      url: string;
      body?: Record<string, string>;
      authorization?: string;
    }> = [];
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
            token_endpoint_auth_methods_supported: ['client_secret_basic'],
          });
        const body =
          request.method === 'POST'
            ? Object.fromEntries(new URLSearchParams(await request.text()))
            : undefined;
        const authorization = request.headers.get('authorization');
        calls.push({
          url: url.pathname,
          ...(body ? { body } : {}),
          ...(authorization ? { authorization } : {}),
        });
        if (url.pathname === '/register')
          return Response.json({
            client_id: 'fake-client',
            client_secret: 'fake-client-secret',
          });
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
      expect(authorize.searchParams.get('code_challenge')).toBe(
        Buffer.from(
          await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode('verifier-value'),
          ),
        ).toString('base64url'),
      );
      const token = await exchangeAuthorizationCode(metadata, {
        code: 'one-time-code',
        redirectUri: `http://127.0.0.1:${fake.port}/callback`,
        clientId: result.clientId,
        verifier: 'verifier-value',
        ...(result.clientSecret ? { clientSecret: result.clientSecret } : {}),
      });
      expect(token.access_token).toBe('access-secret');
      expect(calls.find((call) => call.url === '/token')?.body).toMatchObject({
        code_verifier: 'verifier-value',
        redirect_uri: `http://127.0.0.1:${fake.port}/callback`,
        client_id: 'fake-client',
      });
      expect(calls.find((call) => call.url === '/token')?.authorization).toBe(
        `Basic ${Buffer.from('fake-client:fake-client-secret').toString('base64')}`,
      );
      await refreshOAuthToken(metadata, {
        refreshToken: 'refresh',
        clientId: 'fake-client',
      });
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
        '/token',
        '/register-public',
        '/register-unavailable',
        '/register-unavailable',
      ]);
    } finally {
      fake.stop(true);
    }
  });
  it('discovers an issuer that publishes only openid-configuration (OIDC, like Google)', async () => {
    let fakePort = 0;
    const fake = Bun.serve({
      port: 0,
      fetch: (request) => {
        const url = new URL(request.url);
        if (url.pathname.includes('/.well-known/oauth-protected-resource'))
          return Response.json({
            authorization_servers: [`http://127.0.0.1:${fakePort}/oidc`],
          });
        if (url.pathname === '/oidc/.well-known/openid-configuration')
          return Response.json({
            issuer: `http://127.0.0.1:${fakePort}/oidc`,
            authorization_endpoint: `http://127.0.0.1:${fakePort}/authorize`,
            token_endpoint: `http://127.0.0.1:${fakePort}/token`,
            token_endpoint_auth_methods_supported: [
              'client_secret_post',
              'client_secret_basic',
            ],
          });
        return new Response('not found', { status: 404 });
      },
    });
    if (!fake.port) throw new Error('Fake OAuth server did not bind a port');
    fakePort = fake.port;
    try {
      const metadata = await discoverOAuth(`http://127.0.0.1:${fake.port}/mcp`);
      expect(metadata.issuer).toBe(`http://127.0.0.1:${fakePort}/oidc`);
      expect(metadata.authorizationEndpoint).toBe(
        `http://127.0.0.1:${fakePort}/authorize`,
      );
      expect(metadata.tokenEndpoint).toBe(`http://127.0.0.1:${fakePort}/token`);
      expect(metadata.registrationEndpoint).toBeUndefined();
      expect(metadata.tokenEndpointAuthMethod).toBe('client_secret_post');
    } finally {
      fake.stop(true);
    }
  });
  it('accepts an issuer that differs only by trailing slash (Google lists it with one)', async () => {
    let fakePort = 0;
    const fake = Bun.serve({
      port: 0,
      fetch: (request) => {
        const url = new URL(request.url);
        if (url.pathname.includes('/.well-known/oauth-protected-resource'))
          return Response.json({
            authorization_servers: [`http://127.0.0.1:${fakePort}/oidc/`],
          });
        if (url.pathname === '/oidc/.well-known/openid-configuration')
          return Response.json({
            issuer: `http://127.0.0.1:${fakePort}/oidc`,
            authorization_endpoint: `http://127.0.0.1:${fakePort}/authorize`,
            token_endpoint: `http://127.0.0.1:${fakePort}/token`,
          });
        return new Response('not found', { status: 404 });
      },
    });
    if (!fake.port) throw new Error('Fake OAuth server did not bind a port');
    fakePort = fake.port;
    try {
      const metadata = await discoverOAuth(`http://127.0.0.1:${fake.port}/mcp`);
      expect(metadata.tokenEndpoint).toBe(`http://127.0.0.1:${fakePort}/token`);
    } finally {
      fake.stop(true);
    }
  });
  it('rejects non HTTP OAuth endpoints', async () => {
    await expect(discoverOAuth('javascript:alert(1)')).rejects.toThrow();
  });
});
