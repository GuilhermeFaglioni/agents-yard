import { ApiError } from '../chat/api';

export type AgentServerError =
  | 'handle_taken'
  | 'agent_busy'
  | 'workspace_bot'
  | 'forbidden'
  | 'failed';

export const AGENT_ERROR_KEY: Record<AgentServerError, string> = {
  handle_taken: 'errHandleTaken',
  agent_busy: 'errAgentBusy',
  workspace_bot: 'errWorkspaceBot',
  forbidden: 'errForbidden',
  failed: 'errGeneric',
};

/** Erros de escrita → chave tratada pelo formulário (409 em salvar = handle em uso, §6). */
export function saveErrorOf(e: unknown): AgentServerError {
  if (e instanceof ApiError && e.status === 409) return 'handle_taken';
  if (e instanceof ApiError && e.status === 403) return 'forbidden';
  return 'failed';
}
export function deleteErrorOf(e: unknown): AgentServerError {
  if (e instanceof ApiError && e.status === 409)
    return e.code === 'workspace_bot' ? 'workspace_bot' : 'agent_busy';
  if (e instanceof ApiError && e.status === 403) return 'forbidden';
  return 'failed';
}

/** Erros de time → chave i18n (nome em uso, líder obrigatório, permissão). */
export function teamErrorKey(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'team_name_taken') return 'errTeamName';
    if (e.code === 'team_leader_required') return 'teamLeaderRemoveBlocked';
    if (e.status === 403) return 'errForbidden';
    if (e.code === 'invalid_body') return 'errTeamLeader';
  }
  return 'errGeneric';
}
