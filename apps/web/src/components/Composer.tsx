import { AgentAvatar } from '@agents-yard/ui';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelAgent } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import { applyMention, pressEnter, suggestMentions } from '../chat/mention';

/** Rascunhos por canal, preservados ao trocar de canal (vive enquanto a aba vive). */
const drafts = new Map<string, string>();

export function Composer({
  channelId,
  agents,
  onSend,
}: {
  channelId: string;
  agents: ChannelAgent[];
  onSend: (body: string) => void;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(drafts.get(channelId) ?? '');
  const [caret, setCaret] = useState(text.length);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);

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

  const submit = () => {
    const body = text.trim();
    if (!body) return;
    onSend(body);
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
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          ref={area}
          rows={1}
          value={text}
          aria-label={t('composerLabel')}
          placeholder={t('composerPlaceholder')}
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          onChange={(e) => setBoth(e.target.value, e.target.selectionStart)}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (open && list) {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((active + 1) % list.length);
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((active - 1 + list.length) % list.length);
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setDismissed(true);
                return;
              }
              if (e.key === 'Tab') {
                e.preventDefault();
                const r = pressEnter({
                  text,
                  caret,
                  agents,
                  shift: false,
                  active,
                });
                if (r.kind === 'insert') insertMention(r.text, r.caret);
                return;
              }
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
        <button
          type="submit"
          className="ay-btn primary"
          disabled={!text.trim()}
        >
          {t('send')}
        </button>
      </form>
    </div>
  );
}
