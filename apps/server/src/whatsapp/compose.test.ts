import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';

// WhatsApp · fatia 1 · A1 (R2): whatsmiau e Redis sem porta pública, imagem fixada por digest.
type Service = {
  image?: string;
  ports?: unknown;
  networks?: string[] | Record<string, unknown>;
};
const compose = Bun.YAML.parse(
  readFileSync(
    new URL('../../../../docker-compose.yml', import.meta.url),
    'utf8',
  ),
) as {
  services: Record<string, Service>;
  networks?: Record<string, { internal?: boolean } | null>;
};
const networksOf = (service: Service | undefined) =>
  Array.isArray(service?.networks)
    ? service.networks
    : Object.keys(service?.networks ?? {});

it('A1: whatsmiau fixado por digest, sem porta, e Redis só na rede interna', () => {
  const whatsmiau = compose.services.whatsmiau;
  const redis = compose.services.redis;
  expect(whatsmiau?.image).toMatch(
    /^impedr029\/whatsmiau@sha256:[0-9a-f]{64}$/,
  );
  expect(redis?.image).toMatch(/^redis:[^@]+@sha256:[0-9a-f]{64}$/);
  expect(whatsmiau?.ports).toBeUndefined();
  expect(redis?.ports).toBeUndefined();
  const redisNetworks = networksOf(redis);
  expect(redisNetworks.length).toBeGreaterThan(0);
  for (const name of redisNetworks)
    expect(compose.networks?.[name]?.internal).toBe(true);
  for (const name of redisNetworks)
    expect(networksOf(whatsmiau)).toContain(name);
});
