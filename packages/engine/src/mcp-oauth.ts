import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export type OAuthMetadata = {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  resource?: string;
};
const json = async (url: string, init?: RequestInit) => {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error('OAuth provider request failed');
  return response.json() as Promise<Record<string, unknown>>;
};
export async function discoverOAuth(
  resourceUrl: string,
): Promise<OAuthMetadata> {
  const resource = new URL(resourceUrl);
  const resourceMetadata: Record<string, unknown> = await json(
    `${resource.origin}/.well-known/oauth-protected-resource${resource.pathname === '/' ? '' : resource.pathname}`,
  ).catch((): Record<string, unknown> => ({}));
  const issuers = Array.isArray(resourceMetadata.authorization_servers)
    ? resourceMetadata.authorization_servers
    : [resource.origin];
  for (const issuerValue of issuers) {
    if (typeof issuerValue !== 'string') continue;
    const issuer = new URL(issuerValue);
    const wellKnown = `${issuer.origin}/.well-known/oauth-authorization-server${issuer.pathname === '/' ? '' : issuer.pathname}`;
    const metadata = await json(wellKnown).catch(() => null);
    if (!metadata) continue;
    if (
      typeof metadata.authorization_endpoint === 'string' &&
      typeof metadata.token_endpoint === 'string'
    )
      return {
        issuer:
          typeof metadata.issuer === 'string' ? metadata.issuer : issuerValue,
        authorizationEndpoint: metadata.authorization_endpoint,
        tokenEndpoint: metadata.token_endpoint,
        ...(typeof metadata.registration_endpoint === 'string'
          ? { registrationEndpoint: metadata.registration_endpoint }
          : {}),
        resource: resourceUrl,
      };
  }
  throw new Error('OAuth metadata unavailable');
}
export async function createAuthorizationUrl(
  metadata: OAuthMetadata,
  redirectUri: string,
  state: string,
  verifier: string,
  fallback?: { clientId: string; clientSecret?: string },
) {
  let clientId = fallback?.clientId;
  let clientSecret = fallback?.clientSecret;
  if (metadata.registrationEndpoint) {
    const registration = await json(metadata.registrationEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'client_secret_post',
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
  const url = new URL(metadata.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (metadata.resource) url.searchParams.set('resource', metadata.resource);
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
  if (input.clientSecret) body.set('client_secret', input.clientSecret);
  if (metadata.resource) body.set('resource', metadata.resource);
  const token = await json(metadata.tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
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
  if (input.clientSecret) body.set('client_secret', input.clientSecret);
  if (metadata.resource) body.set('resource', metadata.resource);
  const token = await json(metadata.tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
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
