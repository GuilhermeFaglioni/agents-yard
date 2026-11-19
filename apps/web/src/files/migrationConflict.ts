import { useTranslation } from 'react-i18next';
import { isMigrationConflict, type ServerEvent } from '../chat/types';
import { useToast } from '../ui/Toast';

/** Aviso ao dono quando o runner move uma pasta legada de agente para `*-legado`. */
export function useMigrationConflictNotice(
  nameOf?: (agentId: string) => string | undefined,
) {
  const { t } = useTranslation();
  const toast = useToast();
  return (event: ServerEvent) => {
    if (!isMigrationConflict(event)) return;
    toast.push({
      tone: 'bad',
      text: t('filesMigrationConflict', {
        agent: nameOf?.(event.agentId) ?? event.agentId,
      }),
    });
  };
}
