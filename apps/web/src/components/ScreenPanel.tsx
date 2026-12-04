import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, type ChatApi } from '../chat/api';
import type { Realtime } from '../chat/realtime';
import { isExpiring, screenErrorKey } from '../screen/model';
import {
  type EndReason,
  isScreenEvent,
  type ScreenConnection,
  type ScreenFrame,
  type ScreenInput,
  type ScreenSessionDTO,
} from '../screen/types';
import { Button } from '../ui/Button';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Skeleton } from '../ui/Skeleton';
import { Tag } from '../ui/Tag';

type Kind = 'browser' | 'desktop';
type Help = { motivo: string; at: string } | null;

const MODS = ['Control', 'Alt', 'Shift', 'Meta'];

/**
 * Painel "Tela" (passo 10 · wireframe 11): quadros ao vivo, assumir/devolver, parar e pedido de ajuda.
 * Nada do que a pessoa digita é registrado: a entrada vai direto ao socket.
 */
export function ScreenPanel({
  api,
  realtime,
  orgId,
  runId,
  agentName,
  memberId,
  canControl,
  runFailedCode = null,
  now = Date.now,
  autoReleaseMs = 30_000,
}: {
  api: ChatApi;
  realtime: Realtime;
  orgId: string;
  runId: string;
  agentName: string;
  memberId: string;
  canControl: boolean;
  runFailedCode?: string | null;
  now?: () => number;
  autoReleaseMs?: number;
}) {
  const { t } = useTranslation();
  const [sessions, setSessions] = useState<ScreenSessionDTO[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [help, setHelp] = useState<Help | undefined>(undefined);
  const [frames, setFrames] = useState<Partial<Record<Kind, ScreenFrame>>>({});
  const [picked, setPicked] = useState<Kind | null>(null);
  const [mine, setMine] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; name?: string } | null>(
    null,
  );
  const [ended, setEnded] = useState<EndReason | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [subErr, setSubErr] = useState<string | null>(null);
  const [serverCanControl, setServerCanControl] = useState<boolean | undefined>(
    undefined,
  );
  const [minimized, setMinimized] = useState(false);
  const conn = useRef<ScreenConnection | null>(null);
  const mineRef = useRef<string | null>(null);
  mineRef.current = mine;
  const mayControl = serverCanControl ?? canControl;

  useEffect(() => {
    let live = true;
    api
      .runScreen(orgId, runId)
      .then((r) => {
        if (!live) return;
        if (typeof r.canControl === 'boolean')
          setServerCanControl(r.canControl);
        setSessions(r.sessions);
        const mineS = r.sessions.find(
          (s) => s.controlledBy?.memberId === memberId,
        );
        if (mineS) setMine(mineS.sessionId);
      })
      .catch(() => live && setLoadFailed(true));
    return () => {
      live = false;
    };
  }, [api, orgId, runId, memberId]);

  // eventos da organização que dizem respeito a esta execução
  useEffect(
    () =>
      realtime.connect(orgId, {
        onEvent: (e) => {
          if (!isScreenEvent(e) || !('runId' in e) || e.runId !== runId) return;
          if (
            e.type === 'browser.session.started' ||
            e.type === 'desktop.session.started'
          ) {
            const kind: Kind = e.type.startsWith('browser')
              ? 'browser'
              : 'desktop';
            setEnded(null);
            setSessions((cur) =>
              (cur ?? []).some((s) => s.sessionId === e.sessionId)
                ? cur
                : [
                    ...(cur ?? []),
                    {
                      kind,
                      sessionId: e.sessionId,
                      controlledBy: null,
                      helpRequested: null,
                      ...(e.expiresAt ? { expiresAt: e.expiresAt } : {}),
                    },
                  ],
            );
          } else if (
            e.type === 'browser.session.ended' ||
            e.type === 'desktop.session.ended'
          ) {
            setSessions((cur) =>
              (cur ?? []).filter((s) => s.sessionId !== e.sessionId),
            );
            if (e.type === 'desktop.session.ended') setEnded(e.endReason);
            if (mineRef.current === e.sessionId) setMine(null);
          } else if (e.type === 'browser.help.requested')
            setHelp({ motivo: e.motivo, at: e.at });
          else if (e.type === 'browser.help.resolved') setHelp(null);
          else if (e.type === 'screen.control.changed') {
            setSessions((cur) =>
              (cur ?? []).map((s) =>
                s.sessionId === e.sessionId
                  ? {
                      ...s,
                      controlledBy: e.controlledBy
                        ? {
                            memberId: e.controlledBy,
                            name: s.controlledBy?.name ?? '',
                          }
                        : null,
                    }
                  : s,
              ),
            );
            if (e.controlledBy === memberId) setMine(e.sessionId);
            else if (mineRef.current === e.sessionId) {
              setMine(null);
              if (e.auto) setNotice('auto');
            }
          }
        },
      }),
    [realtime, orgId, runId, memberId],
  );

  // canal screen:<runId> (frames e entrada); `attempt` recria a conexão depois de uma queda
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` é o gatilho de reconexão
  useEffect(() => {
    if (!realtime.screen) return;
    let lost: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const c = realtime.screen(orgId, runId, {
      onSubscribed: (r) => {
        if (r.ok) {
          clearTimeout(lost);
          setSubErr(null);
        } else setSubErr(r.code ?? 'other');
      },
      onFrame: (f) => setFrames((cur) => ({ ...cur, [f.sessionKind]: f })),
      onClose: () => {
        if (mineRef.current && !lost)
          lost = setTimeout(() => {
            setMine(null);
            setNotice('auto');
          }, autoReleaseMs);
        retry = setTimeout(() => setAttempt((n) => n + 1), 1000);
      },
    });
    conn.current = c;
    return () => {
      clearTimeout(lost);
      clearTimeout(retry);
      conn.current = null;
      c.close();
    };
  }, [realtime, orgId, runId, autoReleaseMs, attempt]);

  const list = sessions ?? [];
  const kinds = [...new Set(list.map((s) => s.kind))];
  const kind: Kind | null = kinds.includes(picked as Kind)
    ? (picked as Kind)
    : (kinds[0] ?? null);
  const session = list.find((s) => s.kind === kind) ?? null;
  const frame = kind ? frames[kind] : undefined;
  const helpNow: Help =
    help === undefined
      ? (list.find((s) => s.helpRequested)?.helpRequested ?? null)
      : help;
  const iMine = !!session && mine === session.sessionId;
  const full = iMine && !minimized;
  // biome-ignore lint/correctness/useExhaustiveDependencies: reabre ampliada a cada novo controle
  useEffect(() => {
    if (!iMine) setMinimized(false);
  }, [iMine]);

  const take = async () => {
    if (!session) return;
    setError(null);
    setNotice(null);
    try {
      await api.screenControl(orgId, runId, {
        sessionId: session.sessionId,
        action: 'take',
      });
      setMine(session.sessionId);
    } catch (e) {
      setError({
        key: screenErrorKey(e),
        name: session.controlledBy?.name || t('scrTakenUnknown'),
      });
    }
  };
  const release = async () => {
    if (!session) return;
    setError(null);
    try {
      await api.screenControl(orgId, runId, {
        sessionId: session.sessionId,
        action: 'release',
      });
      setMine(null);
      setHelp(null);
    } catch (e) {
      setError({ key: screenErrorKey(e) });
    }
  };
  const stop = async () => {
    if (!session) return;
    setError(null);
    try {
      await api.screenStop(orgId, runId, { sessionId: session.sessionId });
    } catch (e) {
      setError({ key: screenErrorKey(e) });
      if (e instanceof ApiError && e.status === 404) setSessions([]);
    }
  };

  const send = (input: ScreenInput) => {
    if (session && iMine) conn.current?.sendInput(session.sessionId, input);
  };
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (iMine) viewport.current?.focus();
  }, [iMine]);
  const onMouseDown = (e: React.MouseEvent<HTMLImageElement>) => {
    if (!frame) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width || !r.height) return;
    e.preventDefault();
    send({
      kind: 'mouse',
      x: Math.round((e.clientX - r.left) * (frame.width / r.width)),
      y: Math.round((e.clientY - r.top) * (frame.height / r.height)),
      button: e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left',
    });
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (MODS.includes(e.key)) return;
    e.preventDefault();
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey)
      return send({ kind: 'text', text: e.key });
    const mods = [
      e.ctrlKey && 'ctrl',
      e.altKey && 'alt',
      e.shiftKey && 'shift',
      e.metaKey && 'cmd',
    ].filter(Boolean) as string[];
    send({ kind: 'key', key: [...mods, e.key.toLowerCase()].join('+') });
  };
  const onWheel = (e: React.WheelEvent) =>
    send({
      kind: 'scroll',
      dx: Math.round(e.deltaX),
      dy: Math.round(e.deltaY),
    });

  if (loadFailed)
    return (
      <div className="ay-strip dan" role="alert">
        {t('scrErr_failed')}
      </div>
    );
  if (sessions === null)
    return (
      <div className="ay-screen-wrap" aria-busy="true">
        <Skeleton height={220} radius={14} />
        <Skeleton height={34} radius={8} />
      </div>
    );

  const expiring = !!session?.expiresAt && isExpiring(session.expiresAt, now());
  const label = iMine
    ? t('scrYouControl')
    : helpNow
      ? ''
      : t('scrAgentControls');

  return (
    <div className="ay-screen-wrap">
      {runFailedCode === 'help_timeout' ? (
        <div className="ay-help warn" role="alert">
          <div>
            <b>{t('scrHelpTimeoutTitle', { name: agentName })}</b>
            <small>{t('scrHelpTimeoutBody', { code: runFailedCode })}</small>
          </div>
        </div>
      ) : (
        helpNow && (
          <div className="ay-help" role="alert">
            <div>
              <b>{t('scrHelpTitle', { name: agentName })}</b>
              <small className="ay-untrusted">
                {t('scrUntrusted')} <span>{helpNow.motivo}</span>
              </small>
            </div>
            {mayControl && session && !iMine && (
              <Button variant="primary" size="sm" onClick={() => void take()}>
                {t('scrTake')}
              </Button>
            )}
          </div>
        )
      )}
      {subErr && (
        <div className="ay-strip dan" role="alert">
          {t(
            subErr === 'viewer_limit' || subErr === 'screen_forbidden'
              ? `scrSubErr_${subErr}`
              : 'scrSubErr_other',
          )}{' '}
          <Button
            size="sm"
            onClick={() => {
              setSubErr(null);
              setAttempt((n) => n + 1);
            }}
          >
            {t('retry')}
          </Button>
        </div>
      )}
      {error && (
        <div className="ay-strip warn" role="alert">
          {t(error.key, { name: error.name })}
        </div>
      )}
      {notice === 'auto' && (
        <div className="ay-strip info" role="status">
          {t('scrAutoReleased', { name: agentName })}
        </div>
      )}
      {ended === 'permissions_revoked' && list.length === 0 && (
        <div className="ay-strip dan" role="alert">
          {t('scrPermRevoked')}
        </div>
      )}
      {!session ? (
        ended === 'expired' ? (
          <div className="ay-empty-sm" role="status">
            <p>{t('scrExpired', { name: agentName })}</p>
          </div>
        ) : (
          <div className="ay-empty-sm">
            <h4>{t('scrNoSessionTitle')}</h4>
            <p className="ay-panel-hint">{t('scrNoSessionBody')}</p>
          </div>
        )
      ) : (
        <section
          className={`ay-screen${iMine ? ' mine' : ''}${full ? ' full' : ''}`}
        >
          <div className="ay-screen-head">
            <span
              className={`ay-dot ${helpNow ? 'warn' : 'work'}`}
              aria-hidden="true"
            />
            <b>{t('agentPanelScreen')}</b>
            {kinds.length > 1 ? (
              <SegmentedControl
                items={kinds.map((k) => ({
                  id: k,
                  label: t(
                    k === 'browser' ? 'scrKindBrowser' : 'scrKindDesktop',
                  ),
                }))}
                value={kind ?? 'browser'}
                onChange={(id) => setPicked(id as Kind)}
                ariaLabel={t('scrKinds')}
                idPrefix="scr"
              />
            ) : (
              <Tag tone="accent">
                {t(kind === 'browser' ? 'scrKindBrowser' : 'scrKindDesktop')}
              </Tag>
            )}
            {expiring && <Tag tone="warn">{t('scrExpiring')}</Tag>}
            {iMine && (
              <Button
                size="sm"
                className="ay-screen-toggle"
                onClick={() => setMinimized((m) => !m)}
              >
                {t(full ? 'scrMinimize' : 'scrExpand')}
              </Button>
            )}
          </div>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: a área captura o teclado e o mouse só enquanto a pessoa controla */}
          <div
            ref={viewport}
            className="ay-viewport"
            data-control={iMine ? 'mine' : undefined}
            tabIndex={iMine ? 0 : undefined}
            onKeyDown={iMine ? onKeyDown : undefined}
            onWheel={iMine ? onWheel : undefined}
            onContextMenu={iMine ? (e) => e.preventDefault() : undefined}
          >
            {frame?.placeholder === 'sensitive_focus' ? (
              <p className="ay-viewport-msg">{t('scrSensitive')}</p>
            ) : frame?.data ? (
              <img
                src={`data:${frame.mime};base64,${frame.data}`}
                alt={t('scrLiveAlt', { name: agentName })}
                draggable={false}
                style={
                  frame.width && frame.height
                    ? { aspectRatio: `${frame.width} / ${frame.height}` }
                    : undefined
                }
                onMouseDown={iMine ? onMouseDown : undefined}
              />
            ) : (
              <div
                className="ay-viewport-msg"
                role="status"
                aria-label={t('scrWaitingFrame')}
              >
                {t('scrWaitingFrame')}
              </div>
            )}
            {label && <span className="ay-viewport-badge">{label}</span>}
          </div>
          {mayControl && (
            <div className="ay-screen-actions">
              {iMine ? (
                <Button variant="primary" onClick={() => void release()}>
                  {t('scrRelease')}
                </Button>
              ) : (
                <Button onClick={() => void take()}>{t('scrTake')}</Button>
              )}
              <Button variant="danger" onClick={() => void stop()}>
                {t('scrStop')}
              </Button>
            </div>
          )}
          <p className="ay-panel-hint">
            {!mayControl
              ? t('scrWatchOnly')
              : iMine
                ? t('scrNotRecorded')
                : t('scrWatching')}
          </p>
        </section>
      )}
    </div>
  );
}
