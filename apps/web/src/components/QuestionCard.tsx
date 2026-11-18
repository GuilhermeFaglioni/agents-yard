import { MessageCircleQuestion } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { QuestionDTO } from '../chat/types';
import { Button } from '../ui/Button';
import { Tag } from '../ui/Tag';

export function QuestionCard({
  question,
  error,
  onAnswer,
}: {
  question: QuestionDTO;
  error?: 'forbidden' | 'failed' | undefined;
  onAnswer: (id: string, answer: string) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = question.status === 'pending';
  const send = (answer: string) => {
    const a = answer.trim();
    if (!a) return;
    setBusy(true);
    void Promise.resolve(onAnswer(question.id, a)).finally(() =>
      setBusy(false),
    );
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
              send(text);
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
              disabled={(busy && !error) || !text.trim()}
            >
              {t('answerSend')}
            </Button>
          </form>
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
