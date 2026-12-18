import '../testDom';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { agentStateFor } from '../chat/runState';
import type { RunDTO, StepDTO } from '../chat/types';
import { liveRunOf } from '../tasks/taskFeed';
import { Harness, T } from '../testShell';
import { EvidenceProvider, StepsList } from './StepsList';

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const step = (over: Partial<StepDTO> = {}): StepDTO => ({
  runId: 'r1',
  channelId: 'c1',
  seq: 1,
  kind: 'screenshot',
  toolUseId: null,
  name: null,
  summary: '',
  ok: true,
  data: { kind: 'browser', seq: 1 },
  evidenceId: 'e1',
  createdAt: '2026-12-01T12:00:00.000Z',
  ...over,
});
const mount = (steps: StepDTO[], canSeeDesktop?: boolean) =>
  render(
    <Harness shell={false}>
      <EvidenceProvider value={{ orgId: 'o1', canSeeDesktop }}>
        <StepsList steps={steps} active />
      </EvidenceProvider>
    </Harness>,
  );

describe('A41 · evidência nos passos', () => {
  it('A41: captura do navegador mostra a miniatura da rota de evidência', () => {
    mount([step()]);
    const img = screen.getByAltText(
      T('evidenceAlt_browser'),
    ) as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/api/orgs/o1/runs/r1/evidence/e1');
    expect(screen.getByText(T('evidenceLabel_browser'))).toBeTruthy();
  });

  it('A41: captura de desktop para quem pode ver mostra a miniatura', () => {
    mount([step({ data: { kind: 'desktop', seq: 1 } })], true);
    expect(screen.getByAltText(T('evidenceAlt_desktop'))).toBeTruthy();
  });

  it('A41: desktop oculta (hidden) ou a quem sabidamente não vê não tem imagem', () => {
    mount([step({ data: { kind: 'desktop', seq: 1 }, hidden: true })], true);
    expect(screen.queryByAltText(T('evidenceAlt_desktop'))).toBeNull();
    expect(screen.getByText(T('evidenceDesktopHidden'))).toBeTruthy();
    cleanup();
    mount([step({ data: { kind: 'desktop', seq: 1 } })], false);
    expect(screen.queryByAltText(T('evidenceAlt_desktop'))).toBeNull();
    expect(screen.getByText(T('evidenceDesktopHidden'))).toBeTruthy();
  });

  it('A41: se a imagem do desktop falha (o servidor devolveu "hidden"), troca pelo aviso', () => {
    mount([step({ data: { kind: 'desktop', seq: 1 } })]);
    fireEvent.error(screen.getByAltText(T('evidenceAlt_desktop')));
    expect(screen.queryByAltText(T('evidenceAlt_desktop'))).toBeNull();
    expect(screen.getByText(T('evidenceDesktopHidden'))).toBeTruthy();
  });

  it('A41: passo sem evidenceId mostra só o rótulo', () => {
    mount([step({ evidenceId: null })]);
    expect(screen.getByText(T('evidenceLabel_browser'))).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('A44 · waiting_human', () => {
  const run = (status: RunDTO['status']): RunDTO =>
    ({
      id: 'r1',
      agentId: 'a1',
      channelId: 'c1',
      triggerMessageId: 'm',
      status,
      errorCode: null,
      taskId: 't1',
    }) as RunDTO;
  it('A44: o agente fica "aguardando" e a execução continua viva', () => {
    expect(agentStateFor('waiting_human', false)).toEqual({
      state: 'waiting',
      queued: false,
    });
    expect(
      liveRunOf(
        { t1: { messages: [], runs: { r1: run('waiting_human') } } },
        't1',
      )?.id,
    ).toBe('r1');
  });
  it('A44: rótulo da atividade da tarefa existe nos dois idiomas', () => {
    expect(T('taskActivityRunStatus_waiting_human')).not.toBe(
      'taskActivityRunStatus_waiting_human',
    );
  });
});
