/**
 * Porta e proxy do servidor de dev do Vite (spec docs/specs/passo-12/17-e2e-ci.md, R2).
 * `WEB_PORT` fixa a porta (com `strictPort`: falha em vez de trocar calado); `API_PROXY_TARGET` é o alvo de
 * `/api` e `/hooks`. Sem elas, 5173 e http://localhost:3000, como no `bun run dev`.
 */
type Env = Record<string, string | undefined>;

export function devServerOptions(env: Env) {
  const raw = env.WEB_PORT?.trim();
  const port = raw ? Number(raw) : 5173;
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new Error(`WEB_PORT inválida: "${raw}"`);
  const target = env.API_PROXY_TARGET?.trim() || 'http://localhost:3000';
  return {
    port,
    strictPort: Boolean(raw),
    proxy: {
      '/api': { target, ws: true },
      '/hooks': { target },
    } as Record<string, { target: string; ws?: boolean }>,
  };
}
