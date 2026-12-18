import type { Brain, BrainEvent, BrainTurn } from '@agents-yard/engine';
import type { MachineHub } from './hub';

export function createRunnerBrain(
  hub: Pick<MachineHub, 'request'> &
    Partial<
      Pick<
        MachineHub,
        'gitWorktreeCreate' | 'gitWorktreeRemove' | 'canonicalMachineId'
      >
    >,
  machineId: string | null,
): Brain {
  return {
    kind: 'claude_code',
    async *run(
      turn: BrainTurn,
      signal: AbortSignal,
    ): AsyncIterable<BrainEvent> {
      let turnMachineId = machineId;
      if (turn.devWorktree && hub.canonicalMachineId) {
        try {
          turnMachineId = await hub.canonicalMachineId(turn.orgId);
        } catch {
          turnMachineId = null;
        }
      }
      if (!turnMachineId) {
        yield {
          type: 'error',
          code: 'machine_offline',
          message: 'Agent has no runner machine',
          retryable: true,
        };
        return;
      }
      let preparedTurn = turn;
      if (turn.devWorktree) {
        if (!hub.gitWorktreeCreate || !hub.gitWorktreeRemove) {
          yield {
            type: 'error',
            code: 'unknown',
            message: 'Git worktree operations are unavailable',
            retryable: true,
          };
          return;
        }
        let result: Awaited<
          ReturnType<NonNullable<typeof hub.gitWorktreeCreate>>
        >;
        try {
          result = await hub.gitWorktreeCreate(
            turn.orgId,
            {
              teamId: turn.devWorktree.teamId,
              rootTaskId: turn.devWorktree.rootTaskId,
              repoUrl: turn.devWorktree.repoUrl,
              baseBranch: turn.devWorktree.baseBranch,
              ...(turn.devWorktree.credentialCliId
                ? { credentialCliId: turn.devWorktree.credentialCliId }
                : {}),
              ...(turn.devWorktree.credentialCliCommand
                ? {
                    credentialCliCommand: turn.devWorktree.credentialCliCommand,
                  }
                : {}),
              ...(turn.devWorktree.credentialEnv
                ? { credentialEnv: turn.devWorktree.credentialEnv }
                : {}),
            },
            turnMachineId,
          );
        } catch {
          yield {
            type: 'error',
            code: 'machine_offline',
            message: 'Runner is unavailable for Git setup',
            retryable: true,
          };
          return;
        }
        if (!result.ok || !result.path) {
          const code =
            result.error?.code === 'git_credentials_required'
              ? 'git_credentials_required'
              : 'git_operation_failed';
          yield {
            type: 'error',
            code,
            message: result.error?.message ?? 'Git worktree creation failed',
            retryable: result.error?.retryable ?? true,
          };
          return;
        }
        const rootTaskKey = turn.devWorktree.rootTaskId.slice(0, 12);
        const expectedPath = `orgs/${turn.orgId}/teams/${turn.devWorktree.teamId}/worktrees/${rootTaskKey}`;
        if (result.path !== expectedPath) {
          const removal = await hub.gitWorktreeRemove(
            turn.orgId,
            {
              teamId: turn.devWorktree.teamId,
              rootTaskId: turn.devWorktree.rootTaskId,
            },
            turnMachineId,
          );
          if (!removal.ok)
            yield {
              type: 'error',
              code: 'git_operation_failed',
              message: 'Invalid worktree path and cleanup failed',
              retryable: true,
            };
          yield {
            type: 'error',
            code: 'protocol',
            message: 'Runner returned an invalid worktree path',
            retryable: false,
          };
          return;
        }
        const teamRoot = `orgs/${turn.orgId}/teams/${turn.devWorktree.teamId}`;
        preparedTurn = {
          ...turn,
          cwd: result.path,
          addDirs: [
            ...new Set([
              ...(turn.addDirs ?? []).filter((root) => root !== teamRoot),
              result.path,
              `${teamRoot}/.cache`,
            ]),
          ],
          ...(turn.verify && turn.verifyRoots
            ? {
                verifyRoots: turn.verifyRoots.map((root) =>
                  root === teamRoot ? result.path! : root,
                ),
              }
            : {}),
        };
      }
      for await (const event of hub.request(
        turnMachineId,
        preparedTurn,
        signal,
      )) {
        yield event;
      }
    },
  };
}
