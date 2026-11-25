import { MessageCircleQuestion } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { QuestionDTO } from '../chat/types';
import { oneLine, ruleProblem } from '../rules/text';
import { Button } from '../ui/Button';
import { Switch } from '../ui/Switch';
import { Tag } from '../ui/Tag';
import { RuleField } from './RuleField';

export function QuestionCard({
  question,
  error,
  onAnswer,
}: {
  question: QuestionDTO;
  error?: 'forbidden' | 'failed' | 'ruleLimit' | undefined;
  onAnswer: (
    id: string,
    answer: string,
    opts?: { rememberRule: string },
  ) => unknown;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [remember, setRemember] = useState(false);
  const [rule, setRule] = useState('');
  const pending = question.status === 'pending';
  const send = (answer: string, ruleText?: string) => {
    const a = answer.trim();
    if (!a) return;
    setBusy(true);
    const call = ruleText
      ? onAnswer(question.id, a, { rememberRule: ruleText.trim() })
      : onAnswer(question.id, a);
    void Promise.resolve(call).finally(() => setBusy(false));
  };
  const toggleRemember = (on: boolean) => {
    setRemember(on);
    // sugere a própria resposta como regra; a pessoa edita
    if (on && !rule.trim()) setRule(oneLine(text));
  };
  return (
    <section
      className={`ay-card ay-quest ${question.status}`}
      aria-labelledby={`quest-${question.id}`}
    >
      {pending && <Tag tone="info">{t('questionFrom')}</Tag>}
      <h4 id={`quest-${question.id}`}>
        <MessageCircleQuestion size={16} aria-hidden="true" />{' '}
        {question.question}
      </h4>
      {pending && error && (
        <div className="ay-msg-status failed" role="alert">
          {t('actionFailed')}
        </div>
      )}
      {pending ? (
        <>
          {question.options.length > 0 && (
            <div className="ay-card-actions">
              {question.options.map((o) => (
                <Button
                  key={o}
                  disabled={busy && !error}
                  onClick={() => send(o)}
                >
                  {o}
                </Button>
              ))}
            </div>
          )}
          <form
            className="ay-card-actions"
            onSubmit={(e) => {
              e.preventDefault();
              if (remember && ruleProblem(rule)) return;
              send(text, remember ? rule : undefined);
            }}
          >
            <input
              className="ay-card-input"
              value={text}
              maxLength={4000}
              aria-label={t('answerLabel')}
              placeholder={t('answerPlaceholder')}
              onChange={(e) => setText(e.target.value)}
            />
            <Button
              type="submit"
              variant="primary"
              disabled={
                (busy && !error) ||
                !text.trim() ||
                (remember && ruleProblem(rule) !== null)
              }
            >
              {t('answerSend')}
            </Button>
          </form>
          <div className="ay-swrow">
            <span id={`remq-${question.id}`}>{t('rememberRuleLabel')}</span>
            <Switch
              labelledBy={`remq-${question.id}`}
              checked={remember}
              onChange={toggleRemember}
            />
          </div>
          {remember && (
            <RuleField
              label={t('ruleDenyFieldLabel')}
              value={rule}
              onChange={setRule}
            />
          )}
        </>
      ) : question.status === 'expired' ? (
        <p className="ay-card-result">{t('questionExpired')}</p>
      ) : (
        <p className="ay-card-result">
          {question.answer}
          {question.answeredBy &&
            ` · ${t('byPerson', { name: question.answeredBy.name })}`}
        </p>
      )}
    </section>
  );
}
