export type Tri = 'granted' | 'denied' | 'unknown';

export type BrowserDesktopDTO = {
  settings: {
    browserEnabled: boolean;
    desktopEnabled: boolean;
    browserProfileResetAt: string | null;
  };
  domains: Array<{ domain: string; freeActions: boolean }>;
  apps: Array<{ bundleId: string; name: string }>;
  runner: {
    online: boolean;
    browser: { installed: boolean; version?: string };
    desktop: {
      platform: string;
      supported: boolean;
      hostApp?: string;
      accessibility: Tri;
      screenRecording: Tri;
    };
  };
  activeSessions: Array<{
    kind: 'browser' | 'desktop';
    sessionId: string;
    runId: string;
    expiresAt?: string;
  }>;
  warnings?: string[];
};

export type ScreenSessionDTO = {
  kind: 'browser' | 'desktop';
  sessionId: string;
  controlledBy: null | { memberId: string; name: string };
  helpRequested: null | { motivo: string; at: string };
  expiresAt?: string;
};

export type ScreenFrame = {
  type: 'screen.frame';
  runId: string;
  sessionKind: 'browser' | 'desktop';
  seq: number;
  ts: number;
  width: number;
  height: number;
  mime: 'image/jpeg';
  data?: string | undefined;
  placeholder?: 'sensitive_focus';
};

export type ScreenTab = {
  id: string;
  url: string;
  title: string;
  active: boolean;
};
export type ScreenTabs = {
  type: 'screen.tabs';
  runId: string;
  sessionKind: 'browser';
  tabs: ScreenTab[];
};
export type ScreenNavResult = {
  type: 'screen.nav.result';
  runId: string;
  ok: boolean;
  code?:
    | 'domain_not_allowed'
    | 'invalid_url'
    | 'tab_not_found'
    | 'last_tab'
    | 'tab_limit';
};

export type ScreenInput = {
  kind: 'mouse' | 'key' | 'scroll' | 'text' | 'nav';
  navAction?:
    | 'goto'
    | 'back'
    | 'forward'
    | 'reload'
    | 'tab_new'
    | 'tab_activate'
    | 'tab_close';
  url?: string;
  tabId?: string;
  x?: number;
  y?: number;
  button?: 'left' | 'right' | 'middle';
  key?: string;
  text?: string;
  dx?: number;
  dy?: number;
};

export type ScreenSubscribeResult = { ok: boolean; code?: string };

export type ScreenHandlers = {
  onSubscribed(result: ScreenSubscribeResult): void;
  onFrame(frame: ScreenFrame): void;
  onTabs?(tabs: ScreenTabs): void;
  onNavResult?(result: ScreenNavResult): void;
  onClose(): void;
  onInputRejected?(code: string): void;
};

export type ScreenConnection = {
  sendInput(sessionId: string, input: ScreenInput): void;
  close(): void;
};

export type EndReason =
  | 'expired'
  | 'run_ended'
  | 'stopped_by_user'
  | 'disabled'
  | 'permissions_revoked'
  | 'idle'
  | 'closed_by_agent'
  | 'error'
  | 'runner_lost';

/** Eventos planos do canal da organização (`screen.event` no servidor). */
export type ScreenServerEvent =
  | {
      type: 'browser.session.started' | 'desktop.session.started';
      runId: string;
      agentId: string;
      sessionId: string;
      expiresAt?: string;
    }
  | {
      type: 'browser.session.ended' | 'desktop.session.ended';
      runId: string;
      agentId: string;
      sessionId: string;
      endReason: EndReason;
    }
  | {
      type: 'browser.help.requested';
      runId: string;
      agentId: string;
      motivo: string;
      at: string;
    }
  | {
      type: 'browser.help.resolved';
      runId: string;
      agentId: string;
      outcome: 'resolved' | 'cancelled' | 'timeout';
    }
  | { type: 'screen.permissions.changed'; machineId: string }
  | {
      type: 'browser.profile.reset';
      agentId: string;
      ok: boolean;
      code?: string;
    }
  | {
      type: 'screen.control.changed';
      runId: string;
      sessionId: string;
      controlledBy: string | null;
      auto?: true;
    };

const SCREEN_TYPES = new Set([
  'browser.session.started',
  'desktop.session.started',
  'browser.session.ended',
  'desktop.session.ended',
  'browser.help.requested',
  'browser.help.resolved',
  'screen.permissions.changed',
  'browser.profile.reset',
  'screen.control.changed',
]);
export const isScreenEvent = (e: { type: string }): e is ScreenServerEvent =>
  SCREEN_TYPES.has(e.type);
