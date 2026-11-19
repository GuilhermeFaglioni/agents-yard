import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MEMORY_LIMIT } from '../chat/types';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';

const fmt = (n: number, lang: string) =>
  String(n).replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'en-US' ? ',' : '.');

/** Editor de memória (agente e time): contador `n / 8.000`, Salvar/Descartar/Limpar com confirmação. */
export function MemoryEditor({
  value,
  canEdit,
  hint,
  onSave,
}: {
  /** Texto salvo no servidor. */
  value: string;
  canEdit: boolean;
  hint: string;
  onSave: (text: string) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const text = draft ?? value;
  const dirty = draft !== null && draft !== value;
  const n = Array.from(text).length;
  const over = n - MEMORY_LIMIT;
  const tone = over > 0 ? 'bad' : n > 7000 ? 'warn' : '';
  const run = async (next: string) => {
    setBusy(true);
    try {
      await onSave(next);
      setDraft(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <p className="ay-panel-hint">{hint}</p>
      <textarea
        className="ay-field ay-mem-ta"
        aria-label={t('memoryLabel')}
        value={text}
        readOnly={!canEdit}
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="ay-mem-meta">
        <span
          className={`ay-mem-count ${tone}`}
          data-testid="memory-counter"
          aria-live="polite"
        >
          {fmt(n, i18n.language)} / {fmt(MEMORY_LIMIT, i18n.language)}
        </span>
        {over > 0 && (
          <span className="ay-mem-count bad" role="alert">
            {t('memoryOver', { n: over })}
          </span>
        )}
      </div>
      {canEdit && (
        <div className="ay-form-actions">
          <Button
            variant="primary"
            loading={busy}
            disabled={!dirty || over > 0}
            onClick={() => void run(text)}
          >
            {t('memorySave')}
          </Button>
          <Button
            variant="ghost"
            disabled={!dirty}
            onClick={() => setDraft(null)}
          >
            {t('memoryDiscard')}
          </Button>
          <Button
            variant="ghost"
            disabled={value === '' && !dirty}
            onClick={() => setConfirmClear(true)}
          >
            {t('memoryClear')}
          </Button>
        </div>
      )}
      {confirmClear && (
        <Dialog
          title={t('memoryClearTitle')}
          message={t('memoryClearBody')}
          confirmLabel={t('memoryClearConfirm')}
          danger
          loading={busy}
          onCancel={() => setConfirmClear(false)}
          onConfirm={async () => {
            await run('');
            setConfirmClear(false);
          }}
        />
      )}
    </div>
  );
}
