import { describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { isConnectionEvent, type ServerEvent } from '../chat/types';
import { applyConnectionEvent, cliToolsKey, mcpServersKey } from './cache';

const seed = () => {
  const qc = new QueryClient();
  qc.setQueryData(mcpServersKey('o1'), []);
  qc.setQueryData(cliToolsKey('o1'), []);
  qc.setQueryData(['cliTools', 'o1', 'a1'], []);
  qc.setQueryData(['agents', 'o1'], []);
  return qc;
};
const stale = (qc: QueryClient, key: unknown[]) =>
  qc.getQueryState(key)?.isInvalidated === true;

describe('applyConnectionEvent', () => {
  it('mcp_server.updated e mcp_oauth.updated revalidam só os MCPs', () => {
    for (const type of ['mcp_server.updated', 'mcp_oauth.updated'] as const) {
      const qc = seed();
      applyConnectionEvent(qc, 'o1', { type, mcpServerId: 'm1' });
      expect(stale(qc, [...mcpServersKey('o1')])).toBe(true);
      expect(stale(qc, [...cliToolsKey('o1')])).toBe(false);
    }
  });
  it('cli_tool.updated revalida CLIs (inclusive por agente)', () => {
    const qc = seed();
    applyConnectionEvent(qc, 'o1', {
      type: 'cli_tool.updated',
      cliToolId: 'c1',
    });
    expect(stale(qc, [...cliToolsKey('o1')])).toBe(true);
    expect(stale(qc, ['cliTools', 'o1', 'a1'])).toBe(true);
    expect(stale(qc, [...mcpServersKey('o1')])).toBe(false);
  });
  it('deleted também revalida agentes (vínculos caem em cascata)', () => {
    const qc = seed();
    applyConnectionEvent(qc, 'o1', {
      type: 'mcp_server.deleted',
      mcpServerId: 'm1',
    });
    expect(stale(qc, ['agents', 'o1'])).toBe(true);
    const qc2 = seed();
    applyConnectionEvent(qc2, 'o1', {
      type: 'cli_tool.deleted',
      cliToolId: 'c1',
    });
    expect(stale(qc2, ['agents', 'o1'])).toBe(true);
  });
  it('isConnectionEvent reconhece só os cinco tipos', () => {
    const ev = (type: string) => ({ type }) as unknown as ServerEvent;
    for (const t of [
      'mcp_server.updated',
      'mcp_server.deleted',
      'mcp_oauth.updated',
      'cli_tool.updated',
      'cli_tool.deleted',
    ])
      expect(isConnectionEvent(ev(t))).toBe(true);
    expect(isConnectionEvent(ev('skill.updated'))).toBe(false);
  });
});
