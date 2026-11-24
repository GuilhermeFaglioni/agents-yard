import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { createFakeChat } from '../chat/fakes';
import type { ServerEvent } from '../chat/types';
import { useTeamRealtime } from '../team/useTeamRealtime';
import { Harness } from '../testShell';
import { cliToolsKey, mcpServersKey } from './cache';

const { act, cleanup, render } = await import('@testing-library/react');
afterEach(cleanup);

function Live({
  realtime,
}: {
  realtime: ReturnType<typeof createFakeChat>['realtime'];
}) {
  useTeamRealtime(realtime, 'o1');
  return null;
}

describe('tempo real de conexões', () => {
  it('eventos mcp/cli revalidam o cache; reconectar também', () => {
    const { realtime, emit } = createFakeChat();
    const qc = new QueryClient();
    qc.setQueryData(mcpServersKey('o1'), []);
    qc.setQueryData(cliToolsKey('o1'), []);
    render(
      <Harness qc={qc} shell={false}>
        <Live realtime={realtime} />
      </Harness>,
    );
    const stale = (k: readonly unknown[]) =>
      qc.getQueryState(k)?.isInvalidated === true;
    expect(stale(mcpServersKey('o1'))).toBe(false);
    act(() =>
      emit({
        type: 'mcp_oauth.updated',
        orgId: 'o1',
        mcpServerId: 'm1',
      } as unknown as ServerEvent),
    );
    expect(stale(mcpServersKey('o1'))).toBe(true);
    expect(stale(cliToolsKey('o1'))).toBe(false);
    act(() =>
      emit({
        type: 'cli_tool.updated',
        orgId: 'o1',
        cliToolId: 'c1',
      } as unknown as ServerEvent),
    );
    expect(stale(cliToolsKey('o1'))).toBe(true);
  });
});
