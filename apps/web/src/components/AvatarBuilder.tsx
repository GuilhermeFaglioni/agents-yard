import {
  AgentAvatar,
  type AgentState,
  AVATAR_PALETTE,
  type AvatarConfig,
  defaultAvatarConfig,
  EYES,
  FACIALS,
  GLASSES,
  HAIRS,
  HEADS,
  OUTFITS,
  randomAvatarConfig,
} from '@agents-yard/ui';
import { Dices } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';
import { Switch } from '../ui/Switch';

type ChipKey = 'hair' | 'eyes' | 'facial' | 'glasses' | 'head' | 'outfit';
type SwatchKey = 'skin' | 'hairC' | 'outC' | 'bg';

/** Controles do builder (README §9 F4): chips e amostras para cada opção de `AvatarConfig`. */
export function AvatarBuilder({
  value,
  seed,
  onChange,
  rand = Math.random,
}: {
  value: AvatarConfig;
  /** Seed do "Restaurar" (id do agente, ou o handle enquanto ele não existe). */
  seed: string;
  onChange: (next: AvatarConfig) => void;
  rand?: () => number;
}) {
  const { t } = useTranslation();
  const set = <K extends keyof AvatarConfig>(k: K, v: AvatarConfig[K]) =>
    onChange({ ...value, [k]: v });

  const chips = (key: ChipKey, title: string, list: readonly string[]) => (
    <div>
      <div className="ay-opt-h" id={`opt-${key}`}>
        {title}
      </div>
      <fieldset className="ay-chs ay-fs" aria-labelledby={`opt-${key}`}>
        {list.map((v) => (
          <button
            type="button"
            key={v}
            aria-pressed={value[key] === v}
            className={value[key] === v ? 'on' : ''}
            onClick={() => set(key, v as never)}
          >
            {t(`avatarOpt_${v}`)}
          </button>
        ))}
      </fieldset>
    </div>
  );
  const swatches = (
    key: SwatchKey,
    title: string,
    list: readonly (string | number)[],
    css: (v: string | number) => string,
    disabled = false,
  ) => (
    <div>
      <div className="ay-opt-h">{title}</div>
      <div className="ay-swr">
        {list.map((c, i) => (
          <button
            type="button"
            // biome-ignore lint/suspicious/noArrayIndexKey: posição = índice da paleta
            key={i}
            className={`ay-swc${value[key] === i ? ' on' : ''}`}
            style={{ background: css(c) }}
            aria-pressed={value[key] === i}
            aria-label={t('avatarColorN', { title, n: i + 1 })}
            disabled={disabled}
            onClick={() => set(key, i)}
          />
        ))}
      </div>
    </div>
  );
  return (
    <div className="ay-builder">
      <div className="ay-qrow">
        <Button onClick={() => onChange(randomAvatarConfig(rand))}>
          <Dices size={14} aria-hidden="true" /> {t('avatarSurprise')}
        </Button>
        <Button
          variant="ghost"
          onClick={() => onChange(defaultAvatarConfig(seed))}
        >
          {t('avatarReset')}
        </Button>
      </div>
      {swatches('skin', t('avatarSkin'), AVATAR_PALETTE.skin, (c) => String(c))}
      {chips('hair', t('avatarHair'), HAIRS)}
      {swatches(
        'hairC',
        t('avatarHairColor'),
        AVATAR_PALETTE.hair,
        (c) => String(c),
        value.hair === 'careca',
      )}
      {chips('eyes', t('avatarEyes'), EYES)}
      {chips('facial', t('avatarFacial'), FACIALS)}
      {chips('glasses', t('avatarGlasses'), GLASSES)}
      {chips('head', t('avatarHead'), HEADS)}
      {chips('outfit', t('avatarOutfit'), OUTFITS)}
      {swatches('outC', t('avatarOutfitColor'), AVATAR_PALETTE.outfit, (c) =>
        String(c),
      )}
      {swatches(
        'bg',
        t('avatarBg'),
        AVATAR_PALETTE.bg,
        (h) => `hsl(${h} 34% 40%)`,
      )}
      <div className="ay-field-row">
        <span>{t('avatarBadge')}</span>
        <Switch
          checked={value.badge === 1}
          onChange={(on) => set('badge', on ? 1 : 0)}
          label={t('avatarBadge')}
        />
      </div>
    </div>
  );
}

const STATES: { id: AgentState; key: string }[] = [
  { id: 'idle', key: 'agentStateIdle' },
  { id: 'running', key: 'agentStateRunning' },
  { id: 'waiting', key: 'agentStateWaiting' },
  { id: 'done', key: 'agentStateDone' },
  { id: 'blocked', key: 'agentStateBlocked' },
  { id: 'paused', key: 'agentStatePaused' },
];

/** Prévia fixa do builder: o avatar grande e os estados do agente no chat. */
export function AvatarPreview({
  config,
  seed,
  name,
  handle,
  size = 168,
}: {
  config: AvatarConfig;
  seed: string;
  name: string;
  handle: string;
  size?: number;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<AgentState>('idle');
  return (
    <div className="ay-bprev">
      <div className="ay-stage" data-state={state}>
        <AgentAvatar
          config={config}
          seed={seed}
          state={state}
          size={size}
          label={name}
        />
      </div>
      <div className="nm">{name}</div>
      <div className="hd">@{handle}</div>
      <fieldset className="ay-pvst ay-fs" aria-label={t('agentPreviewState')}>
        {STATES.map((s) => (
          <button
            type="button"
            key={s.id}
            aria-pressed={state === s.id}
            className={state === s.id ? 'on' : ''}
            onClick={() => setState(s.id)}
          >
            {t(s.key)}
          </button>
        ))}
      </fieldset>
      <p className="ay-panel-hint">{t('agentPreviewNote')}</p>
    </div>
  );
}
