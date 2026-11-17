export const HAIRS = [
  'curto',
  'longo',
  'coque',
  'cacheado',
  'raspado',
  'topete',
  'careca',
] as const;
export const EYES = ['pontos', 'grandes', 'cilios'] as const;
export const FACIALS = ['nenhum', 'bigode', 'barba'] as const;
export const GLASSES = ['nenhum', 'quadrado', 'redondo', 'escuros'] as const;
export const HEADS = ['nenhum', 'bone', 'gorro', 'fone', 'laco'] as const;
export const OUTFITS = [
  'camiseta',
  'moletom',
  'blazer',
  'gola',
  'colete',
] as const;

export type AvatarConfig = {
  skin: number;
  hair: (typeof HAIRS)[number];
  hairC: number;
  eyes: (typeof EYES)[number];
  facial: (typeof FACIALS)[number];
  glasses: (typeof GLASSES)[number];
  head: (typeof HEADS)[number];
  outfit: (typeof OUTFITS)[number];
  outC: number;
  bg: number;
  badge: 0 | 1;
};

function hash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Config determinística a partir do seed (id do agente). */
export function defaultAvatarConfig(seed: string): AvatarConfig {
  let h = hash(seed);
  const next = (n: number): number => {
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
    h = (h + 0x9e3779b9) >>> 0;
    return (h >>> 8) % n;
  };
  return {
    skin: next(6),
    hair: HAIRS[next(HAIRS.length)] as AvatarConfig['hair'],
    hairC: next(10),
    eyes: EYES[next(EYES.length)] as AvatarConfig['eyes'],
    facial: 'nenhum',
    glasses: 'nenhum',
    head: 'nenhum',
    outfit: OUTFITS[next(OUTFITS.length)] as AvatarConfig['outfit'],
    outC: next(8),
    bg: next(8),
    badge: 1,
  };
}
