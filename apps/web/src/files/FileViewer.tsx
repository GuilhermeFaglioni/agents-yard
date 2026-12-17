import {
  ArrowLeftRight,
  Download,
  FileText,
  Folder,
  LockKeyhole,
  Maximize2,
  Pencil,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import type { FileEntry, FileRoot } from '../chat/types';
import { Markdown } from '../components/Markdown';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import { formatDate, formatSize } from './FileTree';
import {
  baseName,
  decodeUtf8,
  imageMime,
  isReadOnlyPath,
  isValidName,
  MAX_UPLOAD_BYTES,
  PREVIEW_TEXT_BYTES,
  previewKind,
} from './model';
import { isOffline, useContent } from './useFilesData';

function Preview({
  api,
  orgId,
  root,
  path,
}: {
  api: ChatApi;
  orgId: string;
  root: FileRoot;
  path: string;
}) {
  const { t, i18n } = useTranslation();
  const name = baseName(path);
  const kind = previewKind(name);
  const q = useContent(api, orgId, root, path, kind !== 'binary');
  if (kind === 'binary')
    return <p className="ay-fs-strip">{t('filesNoPreview')}</p>;
  if (q.isLoading) return <Skeleton width="100%" height={120} radius={10} />;
  if (q.isError)
    return (
      <p className="ay-fs-strip err" role="alert">
        {isOffline(q.error)
          ? t('filesOfflineTitle')
          : (q.error as { status?: number }).status === 413
            ? t('filesTooLarge')
            : t('filesPreviewFailed')}
      </p>
    );
  const b64 = q.data?.contentBase64 ?? '';
  if (kind === 'image')
    return (
      <div className="ay-fs-img">
        <img
          alt={t('filesImageAlt', { name })}
          src={`data:${imageMime(name)};base64,${b64}`}
        />
      </div>
    );
  const text = decodeUtf8(b64);
  const big = (q.data?.size ?? 0) > PREVIEW_TEXT_BYTES;
  const shown = big ? text.slice(0, PREVIEW_TEXT_BYTES) : text;
  return (
    <>
      {kind === 'markdown' ? (
        <div className="ay-fs-md">
          <Markdown text={shown} />
        </div>
      ) : (
        <pre className="ay-fs-code">{shown}</pre>
      )}
      {big && (
        <p className="ay-fs-strip warn">
          {t('filesTruncated', {
            shown: formatSize(PREVIEW_TEXT_BYTES, i18n.language),
            total: formatSize(q.data?.size ?? 0, i18n.language),
          })}
        </p>
      )}
    </>
  );
}

/** Visualizador somente leitura no painel: texto, markdown e imagem + ações. */
export function FileViewer({
  api,
  orgId,
  root,
  path,
  entry,
  rootLabel,
  renaming,
  onRenaming,
  wide,
  onWide,
  onDownload,
  onRename,
  onMove,
  onDelete,
}: {
  api: ChatApi;
  orgId: string;
  root: FileRoot;
  path: string;
  entry: FileEntry | undefined;
  rootLabel: string;
  renaming: boolean;
  onRenaming: (on: boolean) => void;
  wide: boolean;
  onWide: () => void;
  onDownload: () => void;
  onRename: (newName: string) => Promise<boolean>;
  onMove: () => void;
  onDelete: () => void;
}) {
  const { t, i18n } = useTranslation();
  const isDir = entry?.kind === 'directory';
  const ro = isReadOnlyPath(path);
  const name = baseName(path);
  const [value, setValue] = useState(name);
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const tooBig = !!entry && entry.size > MAX_UPLOAD_BYTES;
  const save = async () => {
    const v = value.trim();
    if (!isValidName(v)) return setBad(true);
    if (v === name) return onRenaming(false);
    setBusy(true);
    const ok = await onRename(v);
    setBusy(false);
    if (ok) onRenaming(false);
  };
  return (
    <div className="ay-fs-viewer">
      <div className="ay-fs-vhead">
        <span aria-hidden="true">
          {isDir ? (
            <Folder size={16} aria-hidden="true" />
          ) : (
            <FileText size={16} aria-hidden="true" />
          )}
        </span>
        <b className="nm" title={name}>
          {name}
        </b>
        <button
          type="button"
          className={`ay-icon-btn${wide ? ' on' : ''}`}
          aria-pressed={wide}
          aria-label={t('filesExpandPanel')}
          title={t('filesExpandPanel')}
          onClick={onWide}
        >
          <Maximize2 size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="ay-fs-vact">
        {!isDir && (
          <Button size="sm" onClick={onDownload}>
            <Download size={14} aria-hidden="true" /> {t('filesDownload')}
          </Button>
        )}
        <Button size="sm" disabled={ro} onClick={() => onRenaming(true)}>
          <Pencil size={14} aria-hidden="true" /> {t('filesRename')}
        </Button>
        <Button size="sm" disabled={ro} onClick={onMove}>
          <ArrowLeftRight size={14} aria-hidden="true" /> {t('filesMove')}
        </Button>
        <Button size="sm" variant="danger" disabled={ro} onClick={onDelete}>
          <Trash2 size={14} aria-hidden="true" /> {t('filesDelete')}
        </Button>
      </div>
      {renaming && !ro && (
        <form
          className="ay-fs-rn"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <input
            className="ay-field"
            aria-label={t('filesNewName')}
            aria-invalid={bad || undefined}
            // biome-ignore lint/a11y/noAutofocus: abre direto no campo de nome
            autoFocus
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setBad(false);
            }}
            onKeyDown={(e) => e.key === 'Escape' && onRenaming(false)}
          />
          <Button size="sm" variant="primary" type="submit" loading={busy}>
            {t('save')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onRenaming(false)}>
            {t('cancel')}
          </Button>
          {bad && (
            <small className="ay-error" role="alert">
              {t('filesInvalidName')}
            </small>
          )}
        </form>
      )}
      {ro && (
        <p className="ay-fs-strip">
          <LockKeyhole size={14} aria-hidden="true" /> {t('filesReadOnlyNote')}
        </p>
      )}
      <dl className="ay-fs-meta">
        <div>
          <dt>{t('filesMetaPath')}</dt>
          <dd className="mono" title={path}>
            {rootLabel}/{path}
          </dd>
        </div>
        {entry && !isDir && (
          <div>
            <dt>{t('filesMetaSize')}</dt>
            <dd>{formatSize(entry.size, i18n.language)}</dd>
          </div>
        )}
        {entry && (
          <div>
            <dt>{t('filesMetaModified')}</dt>
            <dd>{formatDate(entry.modifiedAt, i18n.language)}</dd>
          </div>
        )}
      </dl>
      {isDir ? null : tooBig ? (
        <p className="ay-fs-strip warn">{t('filesTooLarge')}</p>
      ) : (
        <Preview api={api} orgId={orgId} root={root} path={path} />
      )}
    </div>
  );
}
