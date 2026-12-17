import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { fetchApi } from './chat/api';
import { createFakeChat } from './chat/fakes';
import { wsRealtime } from './chat/realtime';
import i18n from './i18n';
import { authClient } from './lib/auth';
import { applyTheme, readThemePref, watchSystemTheme } from './lib/theme';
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
    const { data } = await authClient.getSession();
    return data ? { user: data.user } : null;
  },
  signIn: async (email, password) => {
    if (fake) return true;
    const { error } = await authClient.signIn.email({ email, password });
    return !error;
  },
  api: fake?.api ?? fetchApi,
  realtime: fake?.realtime ?? wsRealtime,
});
applyTheme(readThemePref());
watchSystemTheme();
const queryClient = new QueryClient();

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
