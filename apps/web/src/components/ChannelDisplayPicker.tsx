import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelDisplay } from '../chat/types';
import { CHANNEL_DISPLAY_OPTIONS } from '../tasks/channelDisplay';

/** Como a tarefa aparece no canal (enquanto executa · só ao concluir · mensagem de conclusão · não mostrar). */
export function ChannelDisplayPicker({
  label,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  value: ChannelDisplay;
  onChange: (next: ChannelDisplay) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const name = useId();
  return (
    <div className="ay-followup">
      <div className="ay-followup-modes" role="radiogroup" aria-label={label}>
        {CHANNEL_DISPLAY_OPTIONS.map((m) => (
          <label
            key={m}
            className={`ay-radio${value === m ? ' on' : ''}${disabled ? ' off' : ''}`}
          >
            <input
              type="radio"
              name={name}
              checked={value === m}
              disabled={disabled}
              onChange={() => {
                if (!disabled) onChange(m);
              }}
            />
            {t(`channelDisplay_${m}`)}
          </label>
        ))}
      </div>
      <small className="ay-panel-hint">{t('channelDisplayHint')}</small>
    </div>
  );
}
