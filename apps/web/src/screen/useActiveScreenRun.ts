import { useEffect, useState } from 'react';
import type { ChatApi } from '../chat/api';
import type { Realtime } from '../chat/realtime';
import type { RunDTO } from '../chat/types';
import { isScreenEvent } from './types';

/** Qual das execuções (vivas) tem sessão de tela: liga a aba/bloco "Tela" só enquanto houver o que mostrar. */
export function useActiveScreenRun(
  api: ChatApi,
  realtime: Realtime,
  orgId: string,
  runIds: string[],
): string | null {
  const [active, setActive] = useState<string[]>([]);
  const key = runIds.join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` resume `runIds`
  useEffect(() => {
    let alive = true;
    const check = (id: string) =>
      api.runScreen(orgId, id).then(
        (r) => {
          if (!alive) return;
          setActive((cur) =>
            r.sessions.length > 0
              ? cur.includes(id)
                ? cur
                : [...cur, id]
              : cur.filter((x) => x !== id),
          );
        },
        () => {},
      );
    for (const id of runIds) void check(id);
    const off = realtime.connect(orgId, {
      onEvent: (e) => {
        if (!isScreenEvent(e) || !('runId' in e) || !runIds.includes(e.runId))
          return;
        if (e.type.endsWith('session.started'))
          setActive((cur) => (cur.includes(e.runId) ? cur : [...cur, e.runId]));
        else if (e.type.endsWith('session.ended')) void check(e.runId);
      },
    });
    return () => {
      alive = false;
      off();
    };
  }, [api, realtime, orgId, key]);
  return runIds.find((id) => active.includes(id)) ?? null;
}

/**
 * Execuções que podem ter sessão de tela: as 5 mais novas, qualquer status. A sessão de navegador
 * sobrevive ao fim do turno (`done`), então filtrar só execuções vivas esconde a aba "Tela".
 */
export function screenCandidateRunIds(runs: Record<string, RunDTO>): string[] {
  return Object.values(runs)
    .map((r) => r.id)
    .sort()
    .reverse()
    .slice(0, 5);
}
