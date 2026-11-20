import type { QueryClient } from '@tanstack/react-query';
import type { ConnectionEvent } from '../chat/types';

export const mcpServersKey = (orgId: string) => ['mcpServers', orgId] as const;
export const connectorCatalogKey = (orgId: string, agentId?: string | null) =>
  agentId === undefined
    ? (['connectorCatalog', orgId] as const)
    : (['connectorCatalog', orgId, agentId] as const);
export const cliToolsKey = (orgId: string) => ['cliTools', orgId] as const;

/**
 * Cadastro de MCP/CLI mudou (§6): revalida só a lista afetada. Exclusão também revalida os agentes,
 * porque os vínculos caem em cascata. Eventos não trazem credenciais nem dados: a web rebusca.
 */
export function applyConnectionEvent(
  qc: QueryClient,
  orgId: string,
  event: ConnectionEvent,
): void {
  const isMcp = event.type.startsWith('mcp_');
  void qc.invalidateQueries({
    queryKey: [isMcp ? 'mcpServers' : 'cliTools', orgId],
  });
  void qc.invalidateQueries({ queryKey: connectorCatalogKey(orgId) });
  if (event.type.endsWith('.deleted'))
    void qc.invalidateQueries({ queryKey: ['agents', orgId] });
}
