import { type AvatarConfig, defaultAvatarConfig } from '@agents-yard/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { avatarConfig } from '../chat/avatar';
import type { AgentDTO } from '../chat/types';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { AvatarBuilder, AvatarPreview } from './AvatarBuilder';

/** "Editar avatar" do painel do agente: o mesmo builder da criação, em modal, persistindo com `PATCH avatar`. */
export function AvatarModal({
  agent,
  onSave,
  onClose,
}: {
  agent: AgentDTO;
  onSave: (config: AvatarConfig) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [cfg, setCfg] = useState<AvatarConfig>(
    () => avatarConfig(agent.avatar) ?? defaultAvatarConfig(agent.id),
  );
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <Modal title={t('agentAvatarEdit')} onClose={onClose} size="wide">
      <div className="ay-bwrap">
        <AvatarPreview
          config={cfg}
          seed={agent.id}
          name={agent.name}
          handle={agent.handle}
        />
        <form
          className="ay-bmain"
          aria-label={t('agentAvatarEdit')}
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setFailed(false);
            try {
              await onSave(cfg);
              onClose();
            } catch {
              setFailed(true);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="ay-stp">
            <AvatarBuilder value={cfg} seed={agent.id} onChange={setCfg} />
          </div>
          {failed && (
            <p className="ay-error" role="alert">
              {t('errGeneric')}
            </p>
          )}
          <div className="ay-modal-actions">
            <Button variant="ghost" onClick={onClose}>
              {t('cancel')}
            </Button>
            <span className="grow" />
            <Button type="submit" variant="primary" loading={busy}>
              {t('agentSave')}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
