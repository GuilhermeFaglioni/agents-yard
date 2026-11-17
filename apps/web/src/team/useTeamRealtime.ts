import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { Realtime } from '../chat/realtime';
import { isTeamEvent } from '../chat/types';
import { applyTeamEvent } from './teamCache';

/** R5: eventos de canal e de agente atualizam o cache do TanStack Query; ao reconectar, revalida. */
export function useTeamRealtime(
  realtime: Realtime,
  orgId: string,
  selfId?: string,
) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!orgId) return;
    return realtime.connect(orgId, {
      onEvent: (event) => {
        if (isTeamEvent(event)) applyTeamEvent(qc, orgId, event, selfId);
      },
      onOpen: (reconnected) => {
        if (!reconnected) return;
        for (const key of ['channels', 'agents', 'members'])
          void qc.invalidateQueries({ queryKey: [key, orgId] });
      },
    });
  }, [realtime, orgId, qc, selfId]);
}
