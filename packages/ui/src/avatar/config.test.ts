import { describe, expect, it } from 'bun:test';
import {
  type AvatarConfig,
  defaultAvatarConfig,
  parseAvatarConfig,
  randomAvatarConfig,
} from './config';
import { AVATAR_PALETTE } from './draw';

describe('defaultAvatarConfig', () => {
  it('A1: é estável entre chamadas com o mesmo seed', () => {
    expect(defaultAvatarConfig('abc')).toEqual(defaultAvatarConfig('abc'));
  });

  it('A1: seeds diferentes dão configs diferentes', () => {
    expect(defaultAvatarConfig('abc')).not.toEqual(defaultAvatarConfig('xyz'));
    expect(defaultAvatarConfig('agent-1')).not.toEqual(
      defaultAvatarConfig('agent-2'),
    );
  });
});

const valid: unknown = {
  skin: 3,
  hair: 'coque',
  hairC: 0,
  eyes: 'cilios',
  facial: 'nenhum',
  glasses: 'redondo',
  head: 'nenhum',
  outfit: 'blazer',
  outC: 1,
  bg: 0,
  badge: 1,
};

describe('parseAvatarConfig', () => {
  it('A2: aceita um JSON válido do §8.1', () => {
    expect(parseAvatarConfig(valid)).toEqual(valid as AvatarConfig);
  });

  it('A2: rejeita valor fora das opções', () => {
    expect(() =>
      parseAvatarConfig({ ...(valid as object), hair: 'moicano' }),
    ).toThrow();
    expect(() =>
      parseAvatarConfig({ ...(valid as object), skin: 6 }),
    ).toThrow();
    expect(() =>
      parseAvatarConfig({ ...(valid as object), hairC: 10 }),
    ).toThrow();
    expect(() =>
      parseAvatarConfig({ ...(valid as object), badge: 2 }),
    ).toThrow();
  });
});

describe('builder de avatar: paletas e sorteio', () => {
  it('as paletas têm exatamente as posições aceitas pelo schema', () => {
    expect(AVATAR_PALETTE.skin).toHaveLength(6);
    expect(AVATAR_PALETTE.hair).toHaveLength(10);
    expect(AVATAR_PALETTE.outfit).toHaveLength(8);
    expect(AVATAR_PALETTE.bg).toHaveLength(8);
  });
  it('randomAvatarConfig sempre passa em parseAvatarConfig, inclusive nos extremos', () => {
    for (const v of [0, 0.5, 0.999999]) {
      const cfg = randomAvatarConfig(() => v);
      expect(parseAvatarConfig(cfg)).toEqual(cfg);
    }
    for (let i = 0; i < 50; i++) parseAvatarConfig(randomAvatarConfig());
  });
});
