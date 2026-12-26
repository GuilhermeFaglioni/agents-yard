import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { createAccountApi } from './account/api';
import { fetchApi } from './chat/api';
import { createFakeChat } from './chat/fakes';
import { wsRealtime } from './chat/realtime';
import i18n from './i18n';
import { authClient } from './lib/auth';
import { applyTheme, readThemePref, watchSystemTheme } from './lib/theme';
import { installPrompt } from './push/install';
import {
  clearApiCache,
  createAppQueryClient,
  listenSwNavigation,
  loadSession,
} from './pwa/offline';
import { createAppRouter } from './router';
import './styles.css';

const fake =
  import.meta.env.VITE_FAKE === '1'
    ? createFakeChat({
        presetSeeds: true,
        demo: import.meta.env.VITE_FAKE_DEMO === '1',
      })
    : null;
const router = createAppRouter({
  getSession: async () => {
    if (fake)
      return { user: { id: 'm1', name: 'Ana', email: 'ana@example.com' } };
    return loadSession(() => authClient.getSession(), {
      online: () => navigator.onLine,
      storage: localStorage,
      clearApiCache,
    });
  },
  signIn: async (email, password) => {
    if (fake) return true;
    const { error } = await authClient.signIn.email({ email, password });
    return !error;
  },
  api: fake?.api ?? fetchApi,
  realtime: fake?.realtime ?? wsRealtime,
  ...(fake ? {} : { account: createAccountApi() }),
});
applyTheme(readThemePref());
watchSystemTheme();
// A oferta de instalação chega cedo; Configurações → Notificações a mostra depois (spec passo-12/16).
installPrompt.listen(window);
const queryClient = createAppQueryClient();
if ('serviceWorker' in navigator)
  listenSwNavigation(
    navigator.serviceWorker as never,
    (url) => void router.history.push(url),
  );

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Elemento raiz ausente');

createRoot(rootElement).render(
  <React.StrictMode>
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  </React.StrictMode>,
);
