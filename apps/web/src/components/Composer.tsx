import { AgentAvatar } from '@agents-yard/ui';
import { FileText, Paperclip, TriangleAlert, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelAgent } from '../chat/api';
import {
  type AttachmentProblem,
  type DraftAttachment,
  type ReadyAttachment,
  useDraftAttachments,
} from '../chat/attachments';
import { avatarConfig } from '../chat/avatar';
import {
  applyMention,
  autocompleteKey,
  pressEnter,
  suggestMentions,
} from '../chat/mention';
import { formatSize } from '../files/FileTree';

/** Rascunhos por canal, preservados ao trocar de canal (vive enquanto a aba vive). */
const drafts = new Map<string, string>();

const PROBLEM: Record<AttachmentProblem, string> = {
  type: 'attachErrorType',
  unreadable: 'attachErrorUnreadable',
  pdfSize: 'attachErrorPdfSize',
  count: 'attachErrorCount',
  total: 'attachErrorTotal',
};

/** Ficha de um anexo escolhido: prévia, tamanho ou motivo da recusa, e remover. */
function DraftChip({
  draft,
  onRemove,
}: {
  draft: DraftAttachment;
  onRemove: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { ready, error, source } = draft;
  const name = ready?.file.name ?? source.name;
  return (
    <li className="ay-att-chip" data-bad={error ? true : undefined}>
      <span className="ay-att-thumb" aria-hidden="true">
        {error ? (
          <TriangleAlert size={16} />
        ) : ready?.url ? (
          <img src={ready.url} alt="" />
        ) : (
          <FileText size={16} />
        )}
      </span>
      <span className="ay-att-text">
        <b>{name}</b>
        {error ? (
          <small role="alert">{t(PROBLEM[error])}</small>
        ) : (
          <small>
            {ready
              ? formatSize(ready.file.size, i18n.language)
              : t('attachPreparing')}
          </small>
        )}
      </span>
      <button
        type="button"
        className="ay-icon-btn"
        aria-label={t('attachRemove', { name })}
        onClick={onRemove}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </li>
  );
}

export function Composer({
  channelId,
  agents,
  onSend,
  placeholder,
}: {
  channelId: string;
  agents: ChannelAgent[];
  onSend: (body: string, attachments: ReadyAttachment[]) => void;
  placeholder?: string | undefined;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(drafts.get(channelId) ?? '');
  const [caret, setCaret] = useState(text.length);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  const files = useDraftAttachments(channelId);
  const input = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const addFiles = useRef(files.add);
  addFiles.current = files.add;
  // A janela inteira aceita o arquivo: solto fora do compositor, o navegador trocaria o app pelo arquivo.
  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      !e.defaultPrevented && !!e.dataTransfer?.types.includes('Files');
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDropping(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDropping(false);
    };
    const drop = (e: DragEvent) => {
      setDropping(false);
      if (!hasFiles(e)) return;
      e.preventDefault();
      addFiles.current([...(e.dataTransfer?.files ?? [])]);
      area.current?.focus();
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  const pendingCaret = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reposiciona o cursor após inserir a menção
  useLayoutEffect(() => {
    const pos = pendingCaret.current;
    if (pos === null) return;
    pendingCaret.current = null;
    area.current?.setSelectionRange(pos, pos);
  }, [text]);

  const insertMention = (value: string, pos: number) => {
    pendingCaret.current = pos;
    setBoth(value, pos);
  };

  const setBoth = (value: string, pos: number) => {
    setText(value);
    setCaret(pos);
    setActive(0);
    setDismissed(false);
    drafts.set(channelId, value);
  };

  const list = dismissed ? null : suggestMentions(text, caret, agents);
  const open = !!list && list.length > 0;

  const canSend = !files.preparing && (!!text.trim() || files.ready.length > 0);
  const submit = () => {
    if (!canSend) return;
    onSend(text.trim(), files.ready);
    files.clear();
    setBoth('', 0);
  };

  return (
    <div className="ay-comp-wrap">
      {open && (
        <div
          className="ay-suggest"
          id={listId}
          role="listbox"
          aria-label={t('mentions')}
        >
          {list.map((a, i) => (
            <div
              tabIndex={-1}
              key={a.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                const r = applyMention(text, caret, a.handle);
                insertMention(r.text, r.caret);
                area.current?.focus();
              }}
            >
              <AgentAvatar
                config={avatarConfig(a.avatar)}
                seed={a.id}
                state="idle"
                size={24}
                label={a.name}
              />
              <b>{a.name}</b>
              <small>@{a.handle}</small>
            </div>
          ))}
        </div>
      )}
      <form
        className="ay-comp"
        data-drop={dropping || undefined}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {dropping && <p className="ay-att-drop">{t('attachDrop')}</p>}
        {files.list.length > 0 && (
          <ul className="ay-att-list" aria-label={t('attachList')}>
            {files.list.map((draft) => (
              <DraftChip
                key={draft.key}
                draft={draft}
                onRemove={() => {
                  files.remove(draft.key);
                  area.current?.focus();
                }}
              />
            ))}
          </ul>
        )}
        <input
          ref={input}
          type="file"
          hidden
          multiple
          accept="image/*,application/pdf"
          data-testid="attach-input"
          onChange={(e) => {
            files.add([...(e.target.files ?? [])]);
            // escolher o mesmo arquivo de novo precisa disparar outra vez
            e.target.value = '';
            area.current?.focus();
          }}
        />
        <button
          type="button"
          className="ay-icon-btn ay-att-add"
          aria-label={t('attachAdd')}
          title={t('attachAdd')}
          onClick={() => input.current?.click()}
        >
          <Paperclip size={18} aria-hidden="true" />
        </button>
        <textarea
          ref={area}
          rows={1}
          value={text}
          aria-label={t('composerLabel')}
          placeholder={placeholder ?? t('composerPlaceholder')}
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          onChange={(e) => setBoth(e.target.value, e.target.selectionStart)}
          onPaste={(e) => {
            const pasted = [...e.clipboardData.files];
            if (!pasted.length) return;
            e.preventDefault();
            files.add(pasted);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            const k = autocompleteKey({
              key: e.key,
              open,
              count: list?.length ?? 0,
              active,
            });
            if (k.kind !== 'none') {
              e.preventDefault();
              if (k.kind === 'move') setActive(k.active);
              else if (k.kind === 'dismiss') setDismissed(true);
              else {
                const r = pressEnter({
                  text,
                  caret,
                  agents,
                  shift: false,
                  active,
                });
                if (r.kind === 'insert') insertMention(r.text, r.caret);
              }
              return;
            }
            if (e.key !== 'Enter') return;
            const r = pressEnter({
              text,
              caret,
              agents,
              shift: e.shiftKey,
              active,
            });
            if (r.kind === 'newline') return;
            e.preventDefault();
            if (r.kind === 'insert') insertMention(r.text, r.caret);
            else submit();
          }}
        />
        <button type="submit" className="ay-btn primary" disabled={!canSend}>
          {t('send')}
        </button>
      </form>
    </div>
  );
}
