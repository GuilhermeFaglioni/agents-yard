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

/** Config efetiva: aplica o figurino do estado (só se outfitByState). */
export function effectiveConfig(
  config: AvatarConfig,
  state: AgentState,
  outfitByState: boolean,
): AvatarConfig & { nightcap: boolean } {
  const eff = { ...config, nightcap: false };
  if (outfitByState && state === 'paused') eff.nightcap = true;
  return eff;
}

const COVERS = new Set(['bone', 'gorro']);

/** Lista ordenada de camadas (de baixo para cima) do avatar. */
export function layersFor(
  config: AvatarConfig,
  state: AgentState,
  { outfitByState = true }: LayersOptions,
): Layer[] {
  const c = effectiveConfig(config, state, outfitByState);
  const covers = COVERS.has(c.head) || c.nightcap;
  const layers: Layer[] = [{ id: 'bg' }];
  if (c.hair === 'longo' || c.hair === 'cacheado') layers.push({ id: 'hair-back' });
  layers.push({ id: 'body' }, { id: 'face' }, { id: 'nose' }, { id: 'eyes' });
  if (c.facial === 'barba') layers.push({ id: 'beard' });
  if (c.facial === 'bigode') layers.push({ id: 'mustache' });
  layers.push({ id: 'mouth', dy: c.facial === 'bigode' ? 2.5 : 0 });
  if (c.hair !== 'careca' && c.hair !== 'raspado')
    layers.push({ id: 'hair-sides' });
  if (!covers && c.hair !== 'careca') layers.push({ id: 'hair-top' });
  if (c.nightcap) layers.push({ id: 'nightcap' });
  else if (c.head !== 'nenhum') layers.push({ id: `head-${c.head}` });
  return layers;
}
