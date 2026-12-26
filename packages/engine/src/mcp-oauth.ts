import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export type OAuthMetadata = {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  resource?: string;
  tokenEndpointAuthMethod?:
    | 'none'
    | 'client_secret_basic'
    | 'client_secret_post';
};
export function validateOAuthUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('OAuth URL scheme is not allowed');
  return url;
}
export const isPrivateAddress = (address: string): boolean => {
  if (
    address === '::1' ||
    address === '::' ||
    /^f[cd]/i.test(address) ||
    /^fe[89ab]/i.test(address) ||
    /^ff/i.test(address) ||
    /^2001:db8:/i.test(address) ||
    /^2001:0:/i.test(address) ||
    /^2002:/i.test(address)
  )
    return true;
  if (address.includes(':'))
    return (
      address.toLowerCase().startsWith('::ffff:') &&
      isPrivateAddress(address.slice(7))
    );
  const parts = address.split('.').map(Number);
  if (parts.length !== 4) return true;
  const a = parts[0] ?? 0,
    b = parts[1] ?? 0;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && b === 51) ||
    (a === 203 && b === 0) ||
    (a === 198 && (b === 18 || b === 19))
  );
};
/** Recusa destino privado (SSRF) e devolve o endereço conferido; `MCP_ALLOW_PRIVATE_NETWORK=1` libera, para serviços na rede de casa. */
export async function assertPublicDestination(url: URL) {
  const allowPrivate =
    process.env.MCP_ALLOW_PRIVATE_NETWORK === '1' ||
    process.env.NODE_ENV === 'test';
  if (!allowPrivate) {
    const addresses = isIP(url.hostname)
      ? [{ address: url.hostname }]
      : await lookup(url.hostname, { all: true });
    if (
      !addresses.length ||
      addresses.some(({ address }) => isPrivateAddress(address))
    )
      throw new Error('OAuth destination is not public');
    // IPv4 primeiro: nem toda rede de casa ou contêiner tem saída IPv6.
    return (
      addresses.find(({ address }) => isIP(address) === 4) ?? addresses[0]
    )?.address;
  }
  return undefined;
}
async function checkedFetch(urlValue: string, init?: RequestInit) {
  const url = validateOAuthUrl(urlValue);
  await assertPublicDestination(url);
  return fetch(url, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
}
const json = async (url: string, init?: RequestInit) => {
  const response = await checkedFetch(url, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    throw new Error(
      typeof body.error === 'string'
        ? body.error
        : `OAuth provider request failed (${response.status})`,
    );
  }
  return response.json() as Promise<Record<string, unknown>>;
};
// Issuer com ou sem barra final é o mesmo servidor (o Google publica sem a barra).
const sameIssuer = (a: unknown, b: string): boolean =>
  typeof a === 'string' && a.replace(/\/$/, '') === b.replace(/\/$/, '');
async function firstMatchingMetadata(
  candidates: string[],
  issuer: string,
): Promise<Record<string, unknown> | null> {
  for (const candidate of candidates) {
    const metadata = await json(candidate).catch(() => null);
    if (metadata && sameIssuer(metadata.issuer, issuer)) return metadata;
  }
  return null;
}
export async function discoverOAuth(
  resourceUrl: string,
): Promise<OAuthMetadata> {
  const resource = validateOAuthUrl(resourceUrl);
  const resourceMetadata: Record<string, unknown> = await json(
    `${resource.origin}/.well-known/oauth-protected-resource${resource.pathname === '/' ? '' : resource.pathname}`,
  ).catch((): Record<string, unknown> => ({}));
  const issuers = Array.isArray(resourceMetadata.authorization_servers)
    ? resourceMetadata.authorization_servers
    : [resource.origin];
  for (const issuerValue of issuers) {
    if (typeof issuerValue !== 'string') continue;
    let issuer: URL;
    try {
      issuer = validateOAuthUrl(issuerValue);
    } catch {
      continue;
    }
    const issuerPath = issuer.pathname === '/' ? '' : issuer.pathname;
    // RFC 8414 primeiro; OIDC (ex.: Google) publica só openid-configuration.
    const metadata = await firstMatchingMetadata(
      [
        `${issuer.origin}/.well-known/oauth-authorization-server${issuerPath}`,
        `${issuer.origin}${issuerPath.replace(/\/$/, '')}/.well-known/openid-configuration`,
      ],
      issuerValue,
    );
    if (!metadata) continue;
    if (
      typeof metadata.authorization_endpoint === 'string' &&
      typeof metadata.token_endpoint === 'string'
    ) {
      validateOAuthUrl(metadata.authorization_endpoint);
      validateOAuthUrl(metadata.token_endpoint);
      if (typeof metadata.registration_endpoint === 'string')
        validateOAuthUrl(metadata.registration_endpoint);
      if (
        typeof metadata.issuer !== 'string' ||
        !sameIssuer(metadata.issuer, issuerValue)
      )
        continue;
      return {
        issuer: metadata.issuer,
        authorizationEndpoint: metadata.authorization_endpoint,
        tokenEndpoint: metadata.token_endpoint,
        ...(typeof metadata.registration_endpoint === 'string'
          ? { registrationEndpoint: metadata.registration_endpoint }
          : {}),
        resource:
          typeof resourceMetadata.resource === 'string'
            ? validateOAuthUrl(resourceMetadata.resource).toString()
            : resourceUrl,
        tokenEndpointAuthMethod: (() => {
          const methods = Array.isArray(
            metadata.token_endpoint_auth_methods_supported,
          )
            ? metadata.token_endpoint_auth_methods_supported.map(String)
            : [];
          return methods.includes('none')
            ? 'none'
            : methods.includes('client_secret_post')
              ? 'client_secret_post'
              : methods.includes('client_secret_basic')
                ? 'client_secret_basic'
                : 'none';
        })(),
      };
    }
  }
  throw new Error('OAuth metadata unavailable');
}
export async function createAuthorizationUrl(
  metadata: OAuthMetadata,
  redirectUri: string,
  state: string,
  verifier: string,
  fallback?: { clientId: string; clientSecret?: string },
  scopes?: readonly string[],
) {
  let clientId = fallback?.clientId;
  let clientSecret = fallback?.clientSecret;
  if (metadata.registrationEndpoint) {
    const registration = await json(metadata.registrationEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: metadata.tokenEndpointAuthMethod ?? 'none',
      }),
    }).catch(() => null);
    if (typeof registration?.client_id === 'string') {
      clientId = registration.client_id;
      clientSecret =
        typeof registration.client_secret === 'string'
          ? registration.client_secret
          : undefined;
    }
  }
  if (!clientId) throw new Error('OAuth client registration required');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const url = validateOAuthUrl(metadata.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (scopes?.length) url.searchParams.set('scope', scopes.join(' '));
  if (metadata.resource) url.searchParams.set('resource', metadata.resource);
  // O Google só devolve refresh token com estes parâmetros próprios; sem ele a conexão morre em uma hora.
  if (url.hostname === 'accounts.google.com') {
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
  }
  return {
    url: url.toString(),
    clientId,
    ...(clientSecret ? { clientSecret } : {}),
  };
}
export async function exchangeAuthorizationCode(
  metadata: OAuthMetadata,
  input: {
    code: string;
    redirectUri: string;
    clientId: string;
    verifier: string;
    clientSecret?: string;
  },
) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.clientId,
    code_verifier: input.verifier,
  });
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
  };
  if (
    input.clientSecret &&
    metadata.tokenEndpointAuthMethod === 'client_secret_basic'
  ) {
    headers.authorization = `Basic ${Buffer.from(`${input.clientId}:${input.clientSecret}`).toString('base64')}`;
  } else if (input.clientSecret) body.set('client_secret', input.clientSecret);
  if (metadata.resource) body.set('resource', metadata.resource);
  const token = await json(metadata.tokenEndpoint, {
    method: 'POST',
    headers,
    body,
  });
  if (typeof token.access_token !== 'string')
    throw new Error('OAuth token response invalid');
  return {
    access_token: token.access_token,
    refresh_token:
      typeof token.refresh_token === 'string' ? token.refresh_token : undefined,
    expires_in:
      typeof token.expires_in === 'number' ? token.expires_in : undefined,
  };
}
export async function refreshOAuthToken(
  metadata: OAuthMetadata,
  input: { refreshToken: string; clientId: string; clientSecret?: string },
) {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: input.refreshToken,
    client_id: input.clientId,
  });
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
  };
  if (
    input.clientSecret &&
    metadata.tokenEndpointAuthMethod === 'client_secret_basic'
  ) {
    headers.authorization = `Basic ${Buffer.from(`${input.clientId}:${input.clientSecret}`).toString('base64')}`;
  } else if (input.clientSecret) body.set('client_secret', input.clientSecret);
  if (metadata.resource) body.set('resource', metadata.resource);
  const token = await json(metadata.tokenEndpoint, {
    method: 'POST',
    headers,
    body,
  });
  if (typeof token.access_token !== 'string')
    throw new Error('OAuth refresh response invalid');
  return {
    access_token: token.access_token,
    refresh_token:
      typeof token.refresh_token === 'string'
        ? token.refresh_token
        : input.refreshToken,
    expires_in:
      typeof token.expires_in === 'number' ? token.expires_in : undefined,
  };
}
export const newOAuthState = () => randomBytes(32).toString('base64url');
export const hashOAuthState = (state: string) =>
  createHash('sha256').update(state).digest('hex');
export const equalOAuthState = (a: string, b: string) => {
  const aa = Buffer.from(a),
    bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
};
