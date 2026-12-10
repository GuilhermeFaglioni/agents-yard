import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { createFakeScreenRealtime } from './fakeScreen';
import { useActiveScreenRun } from './useActiveScreenRun';

const { cleanup, render, waitFor } = await import('@testing-library/react');
afterEach(cleanup);

const kit = createFakeScreenRealtime();
function Probe(p: { api: ChatApi; poll: boolean }) {
  const id = useActiveScreenRun(p.api, kit.realtime, 'o1', ['r1'], {
    poll: p.poll,
    pollMs: 15,
  });
  return <span data-testid="out">{id ?? 'none'}</span>;
}
const apiWith = (calls: { n: number }, startAt: number) =>
  ({
    runScreen: mock(async () => {
      calls.n++;
      return {
        sessions:
          calls.n >= startAt
            ? [
                {
                  kind: 'browser',
                  sessionId: 's',
                  controlledBy: null,
                  helpRequested: null,
                },
              ]
            : [],
      };
    }),
  }) as unknown as ChatApi;

describe('A36 · aba Tela sem depender do evento de sessão', () => {
  it('A36: com execução viva, o polling descobre a sessão aberta depois', async () => {
    const calls = { n: 0 };
    const { getByTestId } = render(<Probe api={apiWith(calls, 3)} poll />);
    expect(getByTestId('out').textContent).toBe('none');
    await waitFor(() => expect(getByTestId('out').textContent).toBe('r1'));
  });

  it('A36: sem execução viva (poll=false) não fica consultando', async () => {
    const calls = { n: 0 };
    render(<Probe api={apiWith(calls, 99)} poll={false} />);
    await new Promise((r) => setTimeout(r, 80));
    expect(calls.n).toBe(1);
  });
});
