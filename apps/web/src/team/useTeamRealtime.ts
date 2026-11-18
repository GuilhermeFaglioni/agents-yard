import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { Realtime } from '../chat/realtime';
import { isTaskEvent, isTeamEvent } from '../chat/types';
import { applyTaskEvent } from '../tasks/taskCache';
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
        else if (isTaskEvent(event)) applyTaskEvent(qc, orgId, event, selfId);
      },
      onOpen: (reconnected) => {
        if (!reconnected) return;
        for (const key of ['channels', 'agents', 'members', 'tasks', 'task'])
          void qc.invalidateQueries({ queryKey: [key, orgId] });
      },
    });
  }, [realtime, orgId, qc, selfId]);
}
