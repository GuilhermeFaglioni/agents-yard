import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { Realtime } from '../chat/realtime';
import { isTaskEvent, isTeamEvent, type ServerEvent } from '../chat/types';
import { applyTaskEvent } from '../tasks/taskCache';
import { applyTeamEvent } from './teamCache';

/** R5: eventos de canal e de agente atualizam o cache do TanStack Query; ao reconectar, revalida. */
export function useTeamRealtime(
  realtime: Realtime,
  orgId: string,
  selfId?: string,
  /** Todo evento recebido (ex.: presença dos agentes na lateral); lido por ref, não reconecta. */
  onAny?: (event: ServerEvent) => void,
) {
  const qc = useQueryClient();
  const tap = useRef(onAny);
  tap.current = onAny;
  useEffect(() => {
    if (!orgId) return;
    return realtime.connect(orgId, {
      onEvent: (event) => {
        tap.current?.(event);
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
