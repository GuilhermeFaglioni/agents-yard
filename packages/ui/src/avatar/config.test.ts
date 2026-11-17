import { describe, expect, it } from 'bun:test';
import { defaultAvatarConfig, parseAvatarConfig } from './config';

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

const valid = {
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
    expect(parseAvatarConfig(valid)).toEqual(valid);
  });

  it('A2: rejeita valor fora das opções', () => {
    expect(() => parseAvatarConfig({ ...valid, hair: 'moicano' })).toThrow();
    expect(() => parseAvatarConfig({ ...valid, skin: 6 })).toThrow();
    expect(() => parseAvatarConfig({ ...valid, hairC: 10 })).toThrow();
    expect(() => parseAvatarConfig({ ...valid, badge: 2 })).toThrow();
  });
});
