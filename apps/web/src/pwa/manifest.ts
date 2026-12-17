/**
 * Manifest da PWA (spec passo-12/16, R1). Fica fora do `vite.config.ts` para ser testável e reaproveitado
 * pela auditoria do build. Cores = `--ay-bg` do tema claro (tokens.css): a barra de status some no app.
 */
export type ManifestIcon = {
  src: string;
  sizes: string;
  type: string;
  purpose: 'any' | 'maskable';
};

export const pwaManifest = {
  id: '/',
  name: 'Agents Yard',
  short_name: 'Agents Yard',
  description:
    'Espaço de trabalho de pessoas e agentes: tarefas, aprovações e impedimentos no desktop e no celular.',
  lang: 'pt-BR',
  dir: 'ltr' as const,
  start_url: '/',
  scope: '/',
  display: 'standalone' as const,
  orientation: 'any' as const,
  theme_color: '#f4f7fb',
  background_color: '#f4f7fb',
  categories: ['productivity', 'business'],
  icons: [
    {
      src: '/icon-192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/icon-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/icon-maskable-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
    {
      src: '/icon.svg',
      sizes: 'any',
      type: 'image/svg+xml',
      purpose: 'any',
    },
  ] satisfies ManifestIcon[],
};
