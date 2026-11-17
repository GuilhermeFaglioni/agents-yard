import type { AvatarConfig } from './config';

export type AgentState =
  | 'idle'
  | 'running'
  | 'waiting'
  | 'typing'
  | 'done'
  | 'blocked'
  | 'paused';

export type Layer = { id: string; dy?: number };

export type LayersOptions = { size: number; outfitByState?: boolean };

export type EffectiveConfig = Omit<AvatarConfig, 'head'> & {
  head: AvatarConfig['head'] | 'nightcap';
  pajama: boolean;
  medal: boolean;
  bandage: boolean;
};

/** Config efetiva: aplica o figurino do estado (só se outfitByState). */
export function effectiveConfig(
  config: AvatarConfig,
  state: AgentState,
  outfitByState: boolean,
): EffectiveConfig {
  const eff: EffectiveConfig = {
    ...config,
    pajama: false,
    medal: false,
    bandage: false,
  };
  if (!outfitByState) return eff;
  if (state === 'running' || state === 'typing') {
    if (['nenhum', 'bone', 'gorro', 'laco'].includes(config.head))
      eff.head = 'fone';
  }
  if (state === 'done') eff.medal = true;
  if (state === 'blocked') eff.bandage = true;
  if (state === 'paused') {
    eff.head = 'nightcap';
    eff.outfit = 'camiseta';
    eff.pajama = true;
  }
  return eff;
}

/** Itens de cabeça que cobrem o cabelo de cima (§8.1). */
export const COVERS = new Set(['bone', 'gorro', 'nightcap']);

const PROPS: Record<AgentState, string[]> = {
  idle: [],
  running: ['code'],
  waiting: ['sign'],
  typing: ['bubble'],
  done: ['thumbs', 'confetti'],
  blocked: ['sweat'],
  paused: ['zzz'],
};

/** Lista ordenada de camadas (de baixo para cima) do avatar. */
export function layersFor(
  config: AvatarConfig,
  state: AgentState,
  { size, outfitByState = true }: LayersOptions,
): Layer[] {
  const c = effectiveConfig(config, state, outfitByState);
  const covers = COVERS.has(c.head);
  const layers: Layer[] = [{ id: 'bg' }];
  if (c.pajama) layers.push({ id: 'stars' });
  if (c.hair === 'longo' || c.hair === 'cacheado')
    layers.push({ id: 'hair-back' });
  layers.push({ id: 'body' });
  if (c.pajama) layers.push({ id: 'pajama' });
  if (c.badge) layers.push({ id: 'badge' });
  if (c.medal) layers.push({ id: 'medal' });
  if (outfitByState && state === 'running') layers.push({ id: 'notebook' });
  layers.push({ id: 'face' }, { id: 'nose' }, { id: 'eyes' });
  if (c.facial === 'barba') layers.push({ id: 'beard' });
  if (c.facial === 'bigode') layers.push({ id: 'mustache' });
  layers.push({ id: 'mouth', dy: c.facial === 'bigode' ? 2.5 : 0 });
  if (c.hair !== 'careca' && c.hair !== 'raspado')
    layers.push({ id: 'hair-sides' });
  if (!covers && c.hair !== 'careca') layers.push({ id: 'hair-top' });
  if (c.glasses !== 'nenhum') layers.push({ id: 'glasses' });
  if (c.head !== 'nenhum')
    layers.push({ id: c.head === 'nightcap' ? 'nightcap' : `head-${c.head}` });
  if (c.bandage) layers.push({ id: 'bandage' });
  if (outfitByState) for (const id of PROPS[state]) layers.push({ id });
  layers.push({ id: size < 36 ? 'indicator-dot' : 'indicator-icon' });
  return layers;
}
