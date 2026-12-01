import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import type { Realtime } from '../chat/realtime';
import type { AgentDTO } from '../chat/types';
import { formatRemaining, isExpiring, remainingSeconds } from '../screen/model';
import { isScreenEvent } from '../screen/types';
import { Button } from '../ui/Button';

export type DesktopBarItem = {
  sessionId: string;
  runId: string;
  agentName: string;
  expiresAt?: string | undefined;
  canStop: boolean;
};

/** Barra fixa "Agente X controlando o desktop" (R7): aparece em toda tela enquanto houver sessão. */
export function DesktopBar({
  items,
  now,
  onStop,
}: {
  items: DesktopBarItem[];
  now: number;
  onStop: (item: DesktopBarItem) => void;
}) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <div className="ay-deskbars">
      {items.map((it) => {
        const expiring = isExpiring(it.expiresAt, now);
        const rest = remainingSeconds(it.expiresAt, now);
        return (
          <div
            key={it.sessionId}
            className="ay-deskbar"
            role="status"
            aria-label={t('deskBarText', { name: it.agentName })}
            data-expiring={expiring ? 'true' : undefined}
          >
            <span className="ay-deskbar-pulse" aria-hidden="true" />
            <span>{t('deskBarText', { name: it.agentName })}</span>
            <span className="ay-deskbar-lim">
              {' · '}
              {expiring
                ? t('deskBarExpiring')
                : rest === null
                  ? t('deskBarUntilRunEnds')
                  : t('deskBarRemaining', { time: formatRemaining(rest) })}
            </span>
            <span className="ay-deskbar-sp" />
            {it.canStop && (
              <Button
                variant="danger"
                aria-label={t('deskBarStopAria', { name: it.agentName })}
                onClick={() => onStop(it)}
              >
                {t('deskBarStop')}
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}

type Live = {
  sessionId: string;
  runId: string;
  agentId: string;
  expiresAt?: string | undefined;
};

/** Carrega as sessões de desktop ativas, acompanha os eventos e liga a barra ao `Parar`. */
export function DesktopBarHost({
  api,
  realtime,
  orgId,
  isOwner,
  agents,
}: {
  api: ChatApi;
  realtime: Realtime;
  orgId: string;
  isOwner: boolean;
  agents: AgentDTO[];
}) {
  const [live, setLive] = useState<Live[]>([]);
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState(Date.now());
  // sessões encerradas por evento: um snapshot atrasado não pode ressuscitá-las
  const endedIds = useRef(new Set<string>());
  const enabledIds = agents
    .filter((a) => a.desktopEnabled)
    .map((a) => a.id)
    .join(',');

  useEffect(() => {
    let alive = true;
    const ids = enabledIds ? enabledIds.split(',') : [];
    void Promise.all(
      ids.map((id) =>
        api.browserDesktop(orgId, id).then(
          (d) =>
            d.activeSessions
              .filter((s) => s.kind === 'desktop')
              .map((s) => ({
                sessionId: s.sessionId,
                runId: s.runId,
                agentId: id,
                expiresAt: s.expiresAt,
              })),
          () => [] as Live[],
        ),
      ),
    ).then((all) => {
      if (!alive) return;
      const fresh = all.flat();
      setLive((cur) => [
        ...cur,
        ...fresh.filter(
          (f) =>
            !endedIds.current.has(f.sessionId) &&
            !cur.some((c) => c.sessionId === f.sessionId),
        ),
      ]);
    });
    return () => {
      alive = false;
    };
  }, [api, orgId, enabledIds]);

  useEffect(
    () =>
      realtime.connect(orgId, {
        onEvent: (e) => {
          if (!isScreenEvent(e)) return;
          if (e.type === 'desktop.session.started') {
            endedIds.current.delete(e.sessionId);
            setLive((cur) =>
              cur.some((c) => c.sessionId === e.sessionId)
                ? cur
                : [
                    ...cur,
                    {
                      sessionId: e.sessionId,
                      runId: e.runId,
                      agentId: e.agentId,
                      expiresAt: e.expiresAt,
                    },
                  ],
            );
          } else if (e.type === 'desktop.session.ended') {
            endedIds.current.add(e.sessionId);
            setLive((cur) => cur.filter((c) => c.sessionId !== e.sessionId));
          }
        },
      }),
    [realtime, orgId],
  );

  // Quem não é dono só para se o servidor mostrar a sessão (iniciador/controlador).
  useEffect(() => {
    if (isOwner) return;
    for (const l of live) {
      if (visible[l.sessionId] !== undefined) continue;
      void api.runScreen(orgId, l.runId).then(
        (r) =>
          setVisible((v) => ({
            ...v,
            [l.sessionId]:
              r.canControl ??
              r.sessions.some(
                (s) => s.sessionId === l.sessionId && s.kind === 'desktop',
              ),
          })),
        () => setVisible((v) => ({ ...v, [l.sessionId]: false })),
      );
    }
  }, [api, orgId, isOwner, live, visible]);

  useEffect(() => {
    if (live.length === 0) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [live.length]);

  const items = useMemo<DesktopBarItem[]>(
    () =>
      live.map((l) => ({
        sessionId: l.sessionId,
        runId: l.runId,
        agentName: agents.find((a) => a.id === l.agentId)?.name ?? '…',
        expiresAt: l.expiresAt,
        canStop: isOwner || visible[l.sessionId] === true,
      })),
    [live, agents, isOwner, visible],
  );

  return (
    <DesktopBar
      items={items}
      now={now}
      onStop={(it) =>
        void api
          .screenStop(orgId, it.runId, { sessionId: it.sessionId })
          .catch(() => {})
      }
    />
  );
}
