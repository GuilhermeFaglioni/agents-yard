import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';
import { FormDialog } from '../ui/FormDialog';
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
    <FormDialog
      title={t('filesNewFolder')}
      lead={t('filesFolderLead')}
      size="sm"
      onClose={onClose}
      busy={busy}
      submitLabel={t('filesCreateFolder')}
      cancelLabel={t('cancel')}
      error={bad ? t('filesInvalidName') : undefined}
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
      <label className="ay-label">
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
    </FormDialog>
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
    <FormDialog
      title={t('filesMove')}
      lead={t('filesMoveLead')}
      size="sm"
      onClose={onClose}
      busy={busy}
      submitLabel={t('filesMove')}
      cancelLabel={t('cancel')}
      error={bad ? t('filesInvalidDir') : undefined}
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
      <label className="ay-label">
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
    </FormDialog>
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
    <FormDialog
      title={t('filesUpload')}
      lead={t('filesUploadLead')}
      onClose={onClose}
      busy={busy}
      disabled={!ok.length}
      submitLabel={t('filesUploadN', { count: ok.length })}
      cancelLabel={t('cancel')}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ok.length) return;
        setBusy(true);
        await onUpload(ok, skipped);
        setBusy(false);
        onClose();
      }}
    >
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
          <Upload size={30} aria-hidden="true" />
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
    </FormDialog>
  );
}

export const FileModals = {
  NewFolder: NewFolderModal,
  Move: MoveModal,
  Upload: UploadModal,
};
