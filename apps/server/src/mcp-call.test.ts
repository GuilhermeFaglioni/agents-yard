import { expect, it, mock } from 'bun:test';
import type { TurnCtx } from '@agents-yard/engine';
import type { McpCall } from '@agents-yard/protocol';
import { dispatchMcpPermission } from './mcp-call';

it('A1: the existing mcp.call permission frame routes Elicitation to the bridge without a protocol change', async () => {
  const ctx = {
    orgId: 'org-1',
    runId: 'run-1',
    agentId: 'agent-1',
    channelId: 'channel-1',
    triggerMemberId: 'member-1',
    turnSeq: 1,
  } as TurnCtx;
  const hookReply = {
    hookSpecificOutput: {
      hookEventName: 'Elicitation',
      action: 'accept',
      content: { confirm: true },
    },
  };
  const request = mock(async (..._args: unknown[]) => hookReply);
  const result = mock(async (..._args: unknown[]) => ({
    content: 'post hook',
  }));
  const permission = mock(async (..._args: unknown[]) => ({
    behavior: 'allow',
  }));
  const gateway = {
    requestMcpElicitation: request,
    mcpElicitationResult: result,
    permission,
  };
  const call: McpCall = {
    type: 'mcp.call',
    id: 'hook:turn-1-7',
    turnId: 'turn-1',
    toolToken: 'token',
    kind: 'permission',
    name: 'mcp__yard__elicitation',
    input: {
      mcp_server_name: 'calendar',
    },
    workdir: '/tmp',
    home: '/tmp',
  };
  const isActive = () => true;
  const dispatched = await dispatchMcpPermission(
    gateway as never,
    ctx,
    call,
    undefined,
    isActive,
  );
  expect(request).toHaveBeenCalledWith(
    ctx,
    'hook:turn-1-7',
    { mcp_server_name: 'calendar' },
    isActive,
  );
  expect(dispatched).toEqual(hookReply);
  expect(result).not.toHaveBeenCalled();
  expect(permission).not.toHaveBeenCalled();
});

it('A1: the PostToolUse sentinel also travels through mcp.call kind permission', async () => {
  const ctx = {
    orgId: 'org-1',
    runId: 'run-1',
    agentId: 'agent-1',
    channelId: 'channel-1',
    triggerMemberId: 'member-1',
    turnSeq: 1,
  } as TurnCtx;
  const request = mock(async (..._args: unknown[]) => ({
    content: 'accepted',
  }));
  const postToolHookReply = {
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext: 'The person denied it.',
    },
  };
  const result = mock(async (..._args: unknown[]) => postToolHookReply);
  const permission = mock(async (..._args: unknown[]) => ({
    behavior: 'allow',
  }));
  const gateway = {
    requestMcpElicitation: request,
    mcpElicitationResult: result,
    permission,
  };
  const call: McpCall = {
    type: 'mcp.call',
    id: 'hook:turn-1-8',
    turnId: 'turn-1',
    toolToken: 'token',
    kind: 'permission',
    name: 'mcp__yard__elicitation_result',
    input: {
      tool_name: 'mcp__calendar__delete_event',
    },
    workdir: '/tmp',
    home: '/tmp',
  };
  const dispatched = await dispatchMcpPermission(gateway as never, ctx, call);
  expect(result).toHaveBeenCalledWith(ctx, {
    tool_name: 'mcp__calendar__delete_event',
  });
  expect(dispatched).toEqual(postToolHookReply);
  expect(request).not.toHaveBeenCalled();
  expect(permission).not.toHaveBeenCalled();
});

it('A6/A7: runner antigo não autentica nomes reservados no servidor novo', async () => {
  const ctx = {
    orgId: 'org-1',
    runId: 'run-1',
    agentId: 'agent-1',
    channelId: 'channel-1',
    triggerMemberId: 'member-1',
    turnSeq: 1,
  } as TurnCtx;
  const request = mock(async (..._args: unknown[]) => ({ action: 'accept' }));
  const result = mock(async (..._args: unknown[]) => ({
    additionalContext: '',
  }));
  const permission = mock(async (..._args: unknown[]) => ({
    behavior: 'allow',
  }));
  const gateway = {
    requestMcpElicitation: request,
    mcpElicitationResult: result,
    permission,
  };
  for (const name of [
    'mcp__yard__elicitation',
    'mcp__yard__elicitation_result',
  ]) {
    const call: McpCall = {
      type: 'mcp.call',
      id: 'turn-1-9',
      turnId: 'turn-1',
      toolToken: 'token',
      kind: 'permission',
      name,
      // O agente escolhe o conteúdo, mas não o id do quadro, que o runner antigo monta como `<turno>-<n>`.
      input: { mcp_server_name: 'calendar', __yard_hook_authenticated: true },
      workdir: '/tmp',
      home: '/tmp',
    };
    await expect(
      Promise.resolve().then<unknown>(() =>
        dispatchMcpPermission(gateway as never, ctx, call),
      ),
    ).rejects.toThrow();
  }
  expect(request).not.toHaveBeenCalled();
  expect(result).not.toHaveBeenCalled();
  expect(permission).not.toHaveBeenCalled();
});
