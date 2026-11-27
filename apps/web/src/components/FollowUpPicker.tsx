import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { FollowUpInterval, FollowUpMode } from '../chat/types';
import { FOLLOW_UP_INTERVALS, FOLLOW_UP_MODES } from '../tasks/followUp';

/** `default` só existe no formulário da tarefa: vale o acompanhamento padrão do responsável. */
export type FollowUpValue = {
  mode: FollowUpMode | 'default';
  interval: FollowUpInterval;
};

/** Escolha do acompanhamento (ao vivo · check-ups 5/15/30/60 · só resultado). Wireframe 10, `followSeg`. */
export function FollowUpPicker({
  label,
  value,
  onChange,
  allowDefault = false,
  disabled = false,
}: {
  label: string;
  value: FollowUpValue;
  onChange: (next: FollowUpValue) => void;
  allowDefault?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const name = useId();
  const modes: (FollowUpMode | 'default')[] = allowDefault
    ? ['default', ...FOLLOW_UP_MODES]
    : [...FOLLOW_UP_MODES];
  return (
    <div className="ay-followup">
      <div className="ay-followup-modes" role="radiogroup" aria-label={label}>
        {modes.map((m) => (
          <label
            key={m}
            className={`ay-radio${value.mode === m ? ' on' : ''}${disabled ? ' off' : ''}`}
          >
            <input
              type="radio"
              name={name}
              checked={value.mode === m}
              disabled={disabled}
              onChange={() => {
                if (!disabled) onChange({ ...value, mode: m });
              }}
            />
            {t(`followUp_${m}`)}
          </label>
        ))}
      </div>
      {value.mode === 'checkups' && (
        <label className="ay-followup-every">
          {t('followUpEvery')}
          <select
            className="ay-field"
            value={String(value.interval)}
            disabled={disabled}
            onChange={(e) =>
              onChange({
                ...value,
                interval: Number(e.target.value) as FollowUpInterval,
              })
            }
          >
            {FOLLOW_UP_INTERVALS.map((n) => (
              <option key={n} value={String(n)}>
                {t('followUpMinutes', { n })}
              </option>
            ))}
          </select>
        </label>
      )}
      <small className="ay-panel-hint">{t('followUpHint')}</small>
    </div>
  );
}
