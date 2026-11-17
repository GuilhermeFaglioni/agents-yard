import { describe, expect, it } from 'bun:test';
import { type AvatarConfig, defaultAvatarConfig } from './config';
import { type AgentState, layersFor } from './layers';

const base: AvatarConfig = {
  ...defaultAvatarConfig('base'),
  hair: 'curto',
  facial: 'nenhum',
  head: 'nenhum',
};
const ids = (c: AvatarConfig, state: AgentState = 'idle', o = {}) =>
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
    expect(
      full({ ...base, facial: 'bigode' }).find((l) => l.id === 'mouth')?.dy,
    ).toBe(2.5);
    expect(full(base).find((l) => l.id === 'mouth')?.dy ?? 0).toBe(0);
  });
});

describe('layersFor — figurino e props por estado', () => {
  const table = {
    idle: [],
    running: ['head-fone', 'notebook', 'code'],
    waiting: ['sign'],
    typing: ['head-fone', 'bubble'],
    done: ['medal', 'thumbs', 'confetti'],
    blocked: ['bandage', 'sweat'],
    paused: ['pajama', 'nightcap', 'zzz', 'stars'],
  } as const;

  for (const [state, expected] of Object.entries(table)) {
    it(`A5: ${state} inclui ${expected.join(', ') || 'só o figurino base'}`, () => {
      const r = ids(base, state as keyof typeof table);
      for (const id of expected) expect(r).toContain(id);
    });
    it(`A5: ${state} com outfitByState false não inclui o figurino do estado`, () => {
      const r = ids(base, state as keyof typeof table, {
        outfitByState: false,
      });
      for (const id of expected) expect(r).not.toContain(id);
    });
  }

  it('A5: running mantém o chapéu/fone próprio quando já tem fone, e troca boné por fone', () => {
    expect(ids({ ...base, head: 'bone' }, 'running')).not.toContain(
      'head-bone',
    );
    expect(ids({ ...base, head: 'bone' }, 'running')).toContain('head-fone');
    expect(ids({ ...base, head: 'fone' }, 'running')).toContain('head-fone');
  });
});

describe('layersFor — tamanho', () => {
  it('A6: size < 36 usa o indicador em ponto; a partir de 36 usa o ícone', () => {
    const at = (size: number) =>
      layersFor(base, 'done', { size, outfitByState: true }).map((l) => l.id);
    expect(at(24)).toContain('indicator-dot');
    expect(at(24)).not.toContain('indicator-icon');
    expect(at(35)).toContain('indicator-dot');
    expect(at(36)).toContain('indicator-icon');
    expect(at(48)).not.toContain('indicator-dot');
  });
});
