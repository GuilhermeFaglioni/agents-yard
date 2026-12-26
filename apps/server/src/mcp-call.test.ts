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
    id: 'mcp-call-7',
    turnId: 'turn-1',
    toolToken: 'token',
    kind: 'permission',
    name: 'mcp__yard__elicitation',
    input: { mcp_server_name: 'calendar' },
    workdir: '/tmp',
    home: '/tmp',
  };
  const dispatched = await dispatchMcpPermission(gateway as never, ctx, call);
  expect(request).toHaveBeenCalledWith(ctx, 'mcp-call-7', call.input);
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
    id: 'mcp-call-8',
    turnId: 'turn-1',
    toolToken: 'token',
    kind: 'permission',
    name: 'mcp__yard__elicitation_result',
    input: { tool_name: 'mcp__calendar__delete_event' },
    workdir: '/tmp',
    home: '/tmp',
  };
  const dispatched = await dispatchMcpPermission(gateway as never, ctx, call);
  expect(result).toHaveBeenCalledWith(ctx, call.input);
  expect(dispatched).toEqual(postToolHookReply);
  expect(request).not.toHaveBeenCalled();
  expect(permission).not.toHaveBeenCalled();
});
