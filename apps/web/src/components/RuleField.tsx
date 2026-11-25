import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { RULE_TEXT_MAX } from '../chat/types';
import { ruleLength, ruleProblem } from '../rules/text';

/** Campo de regra com contador `n/500` (conta o texto aparado, como o servidor) e erro visível. */
export function RuleField({
  label,
  value,
  onChange,
  disabled,
  placeholder,
  rows = 3,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
  rows?: number;
  /** Leva o foco ao campo ao montar (ex.: ao ligar "Lembrar como regra"). */
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const counterId = `${uid}-cnt`;
  const errorId = `${uid}-err`;
  const n = ruleLength(value);
  const problem = ruleProblem(value);
  const over = n - RULE_TEXT_MAX;
  return (
    <div className="ay-rule-field">
      <label>
        {label}
        <textarea
          className="ay-field"
          rows={rows}
          value={value}
          disabled={disabled}
          // biome-ignore lint/a11y/noAutofocus: o campo aparece por ação do usuário e recebe o foco
          autoFocus={autoFocus}
          placeholder={placeholder}
          aria-invalid={problem === 'over' || problem === 'control'}
          aria-describedby={
            problem === 'over' || problem === 'control'
              ? `${counterId} ${errorId}`
              : counterId
          }
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <div className="ay-rule-meta">
        <span
          id={counterId}
          className={`ay-mem-count ${over > 0 ? 'bad' : ''}`}
        >
          {t('ruleCounter', { n })}
        </span>
        {problem === 'over' && (
          <span id={errorId} className="ay-mem-count bad" role="alert">
            {t('ruleOver', { n: over })}
          </span>
        )}
        {problem === 'control' && (
          <span id={errorId} className="ay-mem-count bad" role="alert">
            {t('ruleControl')}
          </span>
        )}
      </div>
    </div>
  );
}
