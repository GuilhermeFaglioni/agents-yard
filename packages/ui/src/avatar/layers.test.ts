import { describe, expect, it } from 'bun:test';
import { type AvatarConfig, defaultAvatarConfig } from './config';
import { layersFor } from './layers';

const base: AvatarConfig = {
  ...defaultAvatarConfig('base'),
  hair: 'curto',
  facial: 'nenhum',
  head: 'nenhum',
};
const ids = (c: AvatarConfig, state = 'idle' as const, o = {}) =>
  layersFor(c, state, { size: 48, outfitByState: true, ...o }).map((l) => l.id);

describe('layersFor — itens de cabeça', () => {
  it('A3: boné, gorro e gorro de dormir não incluem o cabelo de cima, mas incluem laterais e cabelo longo de trás', () => {
    for (const head of ['bone', 'gorro'] as const) {
      const r = ids({ ...base, hair: 'longo', head });
      expect(r).not.toContain('hair-top');
      expect(r).toContain('hair-sides');
      expect(r).toContain('hair-back');
    }
    const sleep = ids({ ...base, hair: 'longo' }, 'paused');
    expect(sleep).toContain('nightcap');
    expect(sleep).not.toContain('hair-top');
    expect(sleep).toContain('hair-sides');
    expect(sleep).toContain('hair-back');
  });

  it('A3: fone e laço mantêm o cabelo de cima', () => {
    for (const head of ['fone', 'laco'] as const) {
      expect(ids({ ...base, head })).toContain('hair-top');
    }
  });
});
