import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import i18n from './i18n';
import { AppShell } from './shell/AppShell';
import { ToastProvider } from './ui/Toast';

/**
 * Moldura de teste: i18n + cache + toasts + `AppShell` (o `SidePanel` precisa dele).
 * Só os testes importam; o DOM global vem de `testDom`.
 */
export function Harness({
  children,
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  shell = true,
}: {
  children: ReactElement;
  qc?: QueryClient;
  shell?: boolean;
}) {
  return (
    <QueryClientProvider client={qc}>
      <I18nextProvider i18n={i18n}>
        <ToastProvider>
          {shell ? (
            <AppShell userId="u1" onOpenPalette={() => {}} sidebar={() => null}>
              {children}
            </AppShell>
          ) : (
            children
          )}
        </ToastProvider>
      </I18nextProvider>
    </QueryClientProvider>
  );
}

export const T = (k: string, o: Record<string, unknown> = {}) =>
  i18n.t(k, o) as string;
