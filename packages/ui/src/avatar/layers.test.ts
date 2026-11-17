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

describe('layersFor — pelos faciais', () => {
  const full = (c: AvatarConfig) =>
    layersFor(c, 'idle', { size: 48, outfitByState: true });

  it('A4: com barba, a boca fica acima (por cima) da barba', () => {
    const r = ids({ ...base, facial: 'barba' });
    expect(r).toContain('beard');
    expect(r.indexOf('mouth')).toBeGreaterThan(r.indexOf('beard'));
  });

  it('A4: com bigode, o bigode fica entre nariz e boca e a boca desce', () => {
    const r = ids({ ...base, facial: 'bigode' });
    expect(r.indexOf('mustache')).toBeGreaterThan(r.indexOf('nose'));
    expect(r.indexOf('mustache')).toBeLessThan(r.indexOf('mouth'));
    expect(full({ ...base, facial: 'bigode' }).find((l) => l.id === 'mouth')?.dy).toBe(2.5);
    expect(full(base).find((l) => l.id === 'mouth')?.dy ?? 0).toBe(0);
  });
});
