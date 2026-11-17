import { useId } from 'react';
import { type AvatarConfig, defaultAvatarConfig } from './config';
import { drawLayer } from './draw';
import {
  type AgentState,
  effectiveConfig,
  type Layer,
  layersFor,
} from './layers';

export type AgentAvatarProps = {
  config: AvatarConfig | null;
  seed: string;
  state: AgentState;
  size: number;
  label: string;
  outfitByState?: boolean;
};

const HEAD_IDS = [
  'face',
  'nose',
  'eyes',
  'beard',
  'mustache',
  'mouth',
  'hair-sides',
  'hair-top',
  'glasses',
  'nightcap',
  'bandage',
];
const isHead = (l: Layer) =>
  HEAD_IDS.includes(l.id) || l.id.startsWith('head-');

/** Avatar vetorial do agente (SVG inline 120×120), desenhado só a partir da config. */
export function AgentAvatar({
  config,
  seed,
  state,
  size,
  label,
  outfitByState = true,
}: AgentAvatarProps) {
  const clipId = `ay-clip-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const cfg = config ?? defaultAvatarConfig(seed);
  const layers = layersFor(cfg, state, { size, outfitByState });
  const ctx = {
    c: effectiveConfig(cfg, state, outfitByState),
    state,
    clipId,
  };
  const art = layers.filter((l) => !l.id.startsWith('indicator-'));
  const bobClass =
    state === 'blocked'
      ? 'ay-vshake'
      : state === 'paused'
        ? 'ay-vbob ay-slow'
        : 'ay-vbob';
  const first = art.findIndex(isHead);
  const last = art.length - 1 - [...art].reverse().findIndex(isHead);
  const draw = (l: Layer) => (
    <g key={l.id}>{drawLayer(l.id, { ...ctx, dy: l.dy })}</g>
  );
  return (
    <span
      className={`ay-avatar${layers.some((l) => l.id === 'indicator-dot') ? ' ay-sm' : ''}`}
      data-state={state}
      style={{ ['--s' as string]: `${size}px` }}
    >
      <span className="ay-tile">
        <svg
          viewBox="0 0 120 120"
          xmlns="http://www.w3.org/2000/svg"
          role="img"
          aria-label={label}
        >
          {art.slice(0, first).map(draw)}
          <g className={bobClass}>{art.slice(first, last + 1).map(draw)}</g>
          {art.slice(last + 1).map(draw)}
        </svg>
      </span>
      <i className="ay-ring" />
      <i className="ay-sig" />
    </span>
  );
}
