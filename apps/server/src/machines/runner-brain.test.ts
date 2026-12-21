import { describe, expect, it } from 'bun:test';
import type { BrainEvent, BrainTurn } from '@agents-yard/engine';
import { createRunnerBrain } from './runner-brain';

describe('RunnerBrain', () => {
  it('leaves verifier cleanup to the root task done transition', async () => {
    const removals: unknown[] = [];
    const hub = {
      canonicalMachineId: async () => 'machine',
      gitWorktreeCreate: async () => ({
        type: 'git.worktree.result' as const,
        id: 'create',
        ok: true,
        path: 'orgs/org/teams/team/worktrees/012345abcdef',
      }),
      gitWorktreeRemove: async (...args: unknown[]) => {
        removals.push(args);
        return { type: 'git.worktree.result' as const, id: 'remove', ok: true };
      },
      async *request() {
        yield {
          type: 'tool_call',
          toolUseId: 'approve',
          name: 'approve_task',
          input: {},
          origin: 'native',
        } as const;
        yield {
          type: 'tool_result',
          toolUseId: 'approve',
          ok: true,
          output: 'approved',
        } as const;
        yield { type: 'done', text: 'approved', sessionId: null } as const;
      },
    };
    const brain = createRunnerBrain(hub, 'machine');
    const turn: Parameters<typeof brain.run>[0] = {
      orgId: 'org',
      runId: 'run',
      agent: {
        id: 'agent',
        handle: 'yardie',
        name: 'Yardie',
        model: null,
        effort: null,
      },
      sessionKey: 'agent:task',
      resumeSessionId: null,
      systemPrompt: 'system',
      prompt: 'review',
      toolToken: 'token',
      cwd: 'orgs/org/teams/team',
      verify: true,
      devWorktree: {
        teamId: 'team',
        rootTaskId: '012345abcdef0000',
        repoUrl: 'https://example.test/repo.git',
        baseBranch: 'main',
      },
    };
    for await (const _event of brain.run(turn, new AbortController().signal)) {
    }
    expect(removals).toHaveLength(0);
  });
  it('retains a dev worktree when verification rejects and forwards verify roots', async () => {
    const removals: unknown[] = [];
    let requested: BrainTurn | undefined;
    const hub = {
      canonicalMachineId: async () => 'machine',
      gitWorktreeCreate: async () => ({
        type: 'git.worktree.result' as const,
        id: 'create',
        ok: true,
        path: 'orgs/org/teams/team/worktrees/012345abcdef',
      }),
      gitWorktreeRemove: async (...args: unknown[]) => {
        removals.push(args);
        return { type: 'git.worktree.result' as const, id: 'remove', ok: true };
      },
      async *request(_machineId: string, turn: BrainTurn) {
        requested = turn;
        yield { type: 'done', text: 'rejected', sessionId: null } as const;
      },
    };
    const brain = createRunnerBrain(hub, 'machine');
    const turn: Parameters<typeof brain.run>[0] = {
      orgId: 'org',
      runId: 'run',
      agent: {
        id: 'agent',
        handle: 'yardie',
        name: 'Yardie',
        model: null,
        effort: null,
      },
      sessionKey: 'agent:task',
      resumeSessionId: null,
      systemPrompt: 'system',
      prompt: 'review',
      toolToken: 'token',
      cwd: 'orgs/org/teams/team',
      verify: true,
      verifyRoots: ['orgs/org/teams/team', 'tasks/012345abcdef'],
      devWorktree: {
        teamId: 'team',
        rootTaskId: '012345abcdef0000',
        repoUrl: 'https://example.test/repo.git',
        baseBranch: 'main',
      },
    };
    for await (const _event of brain.run(turn, new AbortController().signal)) {
    }
    expect(requested).toMatchObject({
      verify: true,
      verifyRoots: [
        'orgs/org/teams/team/worktrees/012345abcdef',
        'tasks/012345abcdef',
      ],
      cwd: 'orgs/org/teams/team/worktrees/012345abcdef',
    });
    expect(removals).toHaveLength(0);
  });
  it('R4: usa a máquina configurada no agente e retorna machine_offline se não houver máquina', async () => {
    const requests: string[] = [];
    const hub = {
      async *request(machineId: string): AsyncIterable<BrainEvent> {
        requests.push(machineId);
        yield { type: 'done', text: 'ok', sessionId: null };
      },
    };
    const brain = createRunnerBrain(hub, 'machine');
    const events = async (turn: Parameters<typeof brain.run>[0]) => {
      const result: BrainEvent[] = [];
      for await (const event of brain.run(turn, new AbortController().signal))
        result.push(event);
      return result;
    };
    const turn: Parameters<typeof brain.run>[0] = {
      orgId: 'org',
      runId: 'run',
      agent: {
        id: 'agent',
        handle: 'yardie',
        name: 'Yardie',
        model: null,
        effort: null,
      },
      sessionKey: 'agent:channel',
      resumeSessionId: null,
      systemPrompt: 'system',
      prompt: 'hello',
      toolToken: 'fixture-turn-token',
      cwd: 'orgs/org/agents/agent',
    };
    expect(await events(turn)).toEqual([
      { type: 'done', text: 'ok', sessionId: null },
    ]);
    expect(requests).toEqual(['machine']);
    const noMachine = createRunnerBrain(hub, null);
    expect(
      await (async () => {
        const out: BrainEvent[] = [];
        for await (const e of noMachine.run(turn, new AbortController().signal))
          out.push(e);
        return out;
      })(),
    ).toEqual([
      {
        type: 'error',
        code: 'machine_offline',
        message: 'Agent has no runner machine',
        retryable: true,
      },
    ]);
  });
});
