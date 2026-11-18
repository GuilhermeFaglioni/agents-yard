import { AgentAvatar } from '@agents-yard/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { avatarConfig } from '../chat/avatar';
import type { AgentDTO } from '../chat/types';
import { Modal } from '../ui/Modal';
import { PersonAvatar } from './PersonAvatar';

export type DmTarget = { kind: 'agent' | 'member'; id: string };

const norm = (s: string) => s.trim().toLowerCase();

/** Modal "Nova mensagem" (README §5: criar = modal): busca pessoas e agentes e abre (ou recupera) a DM. */
export function NewDmModal({
  people,
  agents,
  selfId,
  onPick,
  onClose,
}: {
  people: { id: string; name: string }[];
  agents: AgentDTO[];
  selfId: string;
  onPick: (target: DmTarget) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const needle = norm(q);
  const match = (...parts: string[]) =>
    !needle || parts.some((p) => norm(p).includes(needle));
  const ppl = people.filter((p) => p.id !== selfId && match(p.name));
  const ags = agents.filter((a) => match(a.name, a.handle));
  const pick = async (target: DmTarget) => {
    setBusy(true);
    setFailed(false);
    try {
      await onPick(target);
      onClose();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={t('dmNew')} onClose={onClose}>
      <div className="ay-modal-form">
        <input
          className="ay-field"
          type="search"
          // biome-ignore lint/a11y/noAutofocus: o modal abre no campo de busca (README §5)
          autoFocus
          aria-label={t('dmNewSearch')}
          placeholder={t('dmNewSearch')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="ay-dm-pick" aria-busy={busy}>
          {ppl.length > 0 && <div className="ay-k">{t('channelPeople')}</div>}
          {ppl.map((p) => (
            <button
              type="button"
              key={`m${p.id}`}
              className="ay-mbr"
              disabled={busy}
              onClick={() => void pick({ kind: 'member', id: p.id })}
            >
              <PersonAvatar id={p.id} name={p.name} small />
              <span>{p.name}</span>
            </button>
          ))}
          {ags.length > 0 && <div className="ay-k">{t('agents')}</div>}
          {ags.map((a) => (
            <button
              type="button"
              key={`a${a.id}`}
              className="ay-mbr"
              disabled={busy}
              onClick={() => void pick({ kind: 'agent', id: a.id })}
            >
              <AgentAvatar
                config={avatarConfig(a.avatar)}
                seed={a.id}
                state="idle"
                size={26}
                label={a.name}
              />
              <span>
                {a.name}
                <small>@{a.handle}</small>
              </span>
            </button>
          ))}
          {ppl.length === 0 && ags.length === 0 && (
            <p className="ay-panel-hint">{t('dmNewNone')}</p>
          )}
        </div>
        {failed && (
          <small className="ay-error" role="alert">
            {t('dmOpenFailed')}
          </small>
        )}
      </div>
    </Modal>
  );
}
