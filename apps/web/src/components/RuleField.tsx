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
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
  rows?: number;
}) {
  const { t } = useTranslation();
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
          placeholder={placeholder}
          aria-invalid={problem === 'over' || problem === 'control'}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <div className="ay-rule-meta">
        <span
          className={`ay-mem-count ${over > 0 ? 'bad' : ''}`}
          aria-live="polite"
        >
          {t('ruleCounter', { n })}
        </span>
        {problem === 'over' && (
          <span className="ay-mem-count bad" role="alert">
            {t('ruleOver', { n: over })}
          </span>
        )}
        {problem === 'control' && (
          <span className="ay-mem-count bad" role="alert">
            {t('ruleControl')}
          </span>
        )}
      </div>
    </div>
  );
}
