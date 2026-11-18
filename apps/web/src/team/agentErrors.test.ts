import { describe, expect, it } from 'bun:test';
import { ApiError } from '../chat/api';
import { deleteErrorOf, saveErrorOf, teamErrorKey } from './agentErrors';

describe('erros de agente e time', () => {
  it('salvar: 409 = handle em uso; 403 = sem permissão; resto = falha', () => {
    expect(saveErrorOf(new ApiError(409))).toBe('handle_taken');
    expect(saveErrorOf(new ApiError(403))).toBe('forbidden');
    expect(saveErrorOf(new Error('x'))).toBe('failed');
  });
  it('apagar: 409 workspace_bot vs. agente ocupado', () => {
    expect(deleteErrorOf(new ApiError(409, 'workspace_bot'))).toBe(
      'workspace_bot',
    );
    expect(deleteErrorOf(new ApiError(409, 'agent_busy'))).toBe('agent_busy');
  });
  it('time: nome em uso, líder obrigatório e permissão', () => {
    expect(teamErrorKey(new ApiError(409, 'team_name_taken'))).toBe(
      'errTeamName',
    );
    expect(teamErrorKey(new ApiError(409, 'team_leader_required'))).toBe(
      'teamLeaderRemoveBlocked',
    );
    expect(teamErrorKey(new ApiError(403, 'forbidden'))).toBe('errForbidden');
    expect(teamErrorKey(new Error('x'))).toBe('errGeneric');
  });
});
