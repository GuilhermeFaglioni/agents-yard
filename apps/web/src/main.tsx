import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { fetchApi } from './chat/api';
import { wsRealtime } from './chat/realtime';
import i18n from './i18n';
import { authClient } from './lib/auth';
import { createAppRouter } from './router';
import './styles.css';

const router = createAppRouter({
  getSession: async () => {
    const { data } = await authClient.getSession();
    return data ? { user: data.user } : null;
  },
  api: fetchApi,
  realtime: wsRealtime,
});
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
