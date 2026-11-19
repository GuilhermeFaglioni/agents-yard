import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { formatSize } from './FileTree';
import { isValidDir, isValidName, MAX_UPLOAD_BYTES } from './model';

function NewFolderModal({
  where,
  onCreate,
  onClose,
}: {
  where: string;
  onCreate: (name: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={t('filesNewFolder')} onClose={onClose} size="sm">
      <form
        className="ay-modal-form"
        aria-label={t('filesNewFolder')}
        onSubmit={async (e) => {
          e.preventDefault();
          const v = name.trim();
          if (!isValidName(v)) return setBad(true);
          setBusy(true);
          const ok = await onCreate(v);
          setBusy(false);
          if (ok) onClose();
        }}
      >
        <label>
          {t('filesFolderName')}
          <input
            className="ay-field"
            // biome-ignore lint/a11y/noAutofocus: o modal abre no primeiro campo (README §5)
            autoFocus
            value={name}
            placeholder={t('filesFolderPlaceholder')}
            aria-invalid={bad || undefined}
            onChange={(e) => {
              setName(e.target.value);
              setBad(false);
            }}
          />
        </label>
        <small className="ay-hint">{t('filesFolderWhere', { where })}</small>
        {bad && (
          <small className="ay-error" role="alert">
            {t('filesInvalidName')}
          </small>
        )}
        <div className="ay-taskform-actions">
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            {t('filesCreateFolder')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function MoveModal({
  initial,
  onMove,
  onClose,
}: {
  initial: string;
  onMove: (dir: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [dir, setDir] = useState(initial);
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={t('filesMove')} onClose={onClose} size="sm">
      <form
        className="ay-modal-form"
        aria-label={t('filesMove')}
        onSubmit={async (e) => {
          e.preventDefault();
          const v = dir.trim().replace(/\/+$/, '');
          if (!isValidDir(v)) return setBad(true);
          setBusy(true);
          const ok = await onMove(v);
          setBusy(false);
          if (ok) onClose();
        }}
      >
        <label>
          {t('filesMoveTo')}
          <input
            className="ay-field"
            // biome-ignore lint/a11y/noAutofocus: o modal abre no primeiro campo (README §5)
            autoFocus
            value={dir}
            aria-invalid={bad || undefined}
            onChange={(e) => {
              setDir(e.target.value);
              setBad(false);
            }}
          />
        </label>
        <small className="ay-hint">{t('filesMoveHint')}</small>
        {bad && (
          <small className="ay-error" role="alert">
            {t('filesInvalidDir')}
          </small>
        )}
        <div className="ay-taskform-actions">
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            {t('filesMove')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function UploadModal({
  where,
  onUpload,
  onClose,
}: {
  where: string;
  /** Devolve `true` quando terminou (mesmo com falhas por arquivo, já avisadas). */
  onUpload: (valid: File[], skipped: number) => Promise<void>;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const add = (list: FileList | File[] | null | undefined) => {
    const next = Array.from(list ?? []);
    if (next.length) setFiles((f) => [...f, ...next]);
  };
  const ok = files.filter((f) => f.size <= MAX_UPLOAD_BYTES);
  const skipped = files.length - ok.length;
  return (
    <Modal title={t('filesUpload')} onClose={onClose}>
      <div className="ay-modal-form">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: zona de soltar arquivos; o botão ao lado é o caminho por teclado */}
        <div
          className="ay-fs-drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            add(e.dataTransfer?.files);
          }}
        >
          <div aria-hidden="true" className="big">
            ⭱
          </div>
          <p>{t('filesUploadDrop')}</p>
          <Button onClick={() => input.current?.click()}>
            {t('filesUploadChoose')}
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            aria-label={t('filesUploadChoose')}
            onChange={(e) => {
              add(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
        <small className="ay-hint">{t('filesUploadLimit', { where })}</small>
        {files.length > 0 && (
          <ul className="ay-fs-upl-list">
            {files.map((f, i) => {
              const big = f.size > MAX_UPLOAD_BYTES;
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: mesmo nome pode repetir na seleção
                <li key={i} className={`ay-fs-upl${big ? ' bad' : ''}`}>
                  <span>{f.name}</span>
                  <small>
                    {formatSize(f.size, i18n.language)} ·{' '}
                    {big ? t('filesUploadTooBig') : t('filesUploadReady')}
                  </small>
                </li>
              );
            })}
          </ul>
        )}
        <div className="ay-taskform-actions">
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!ok.length}
            onClick={async () => {
              setBusy(true);
              await onUpload(ok, skipped);
              setBusy(false);
              onClose();
            }}
          >
            {t('filesUploadN', { count: ok.length })}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export const FileModals = {
  NewFolder: NewFolderModal,
  Move: MoveModal,
  Upload: UploadModal,
};
