import type { BrowserDesktopDTO } from '../screen/types';
import type { ChatApi } from './api';

type Api = Pick<
  ChatApi,
  | 'browserDesktop'
  | 'patchBrowserDesktop'
  | 'putBrowserDomains'
  | 'putDesktopApps'
  | 'resetBrowserProfile'
  | 'recheckPermissions'
  | 'runScreen'
  | 'screenControl'
  | 'screenStop'
>;

/** Navegador e desktop falsos (VITE_FAKE=1 e testes): tudo em memória, sem sessão ativa. */
export function createFakePasso10() {
  let data: BrowserDesktopDTO = {
    settings: {
      browserEnabled: false,
      desktopEnabled: false,
      browserProfileResetAt: null,
    },
    domains: [],
    apps: [],
    runner: {
      online: true,
      browser: { installed: true, version: '1.57.0' },
      desktop: {
        platform: 'darwin',
        supported: true,
        hostApp: 'Terminal',
        accessibility: 'granted',
        screenRecording: 'granted',
      },
    },
    activeSessions: [],
  };
  const api: Api = {
    browserDesktop: async () => data,
    patchBrowserDesktop: async (_o, _a, patch) => {
      data = { ...data, settings: { ...data.settings, ...patch } };
      return data;
    },
    putBrowserDomains: async (_o, _a, domains) => {
      data = { ...data, domains };
      return { domains };
    },
    putDesktopApps: async (_o, _a, apps) => {
      data = { ...data, apps };
      return { apps };
    },
    resetBrowserProfile: async () => {
      data = {
        ...data,
        settings: {
          ...data.settings,
          browserProfileResetAt: new Date().toISOString(),
        },
      };
    },
    recheckPermissions: async () => data.runner,
    runScreen: async () => ({ sessions: [] }),
    screenControl: async () => ({ ok: true, controlledBy: null }),
    screenStop: async () => ({ ok: true, ended: false }),
  };
  return { api };
}
