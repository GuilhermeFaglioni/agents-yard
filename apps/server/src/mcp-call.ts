import type { createToolGateway, TurnCtx } from '@agents-yard/engine';
import type { McpCall } from '@agents-yard/protocol';

type McpPermissionGateway = Pick<
  ReturnType<typeof createToolGateway>,
  'permission' | 'requestMcpElicitation' | 'mcpElicitationResult'
>;

const MCP_HOOK_AUTHENTICATED_FIELD = '__yard_hook_authenticated';

function verifiedHookInput(call: McpCall) {
  if (
    call.name !== 'mcp__yard__elicitation' &&
    call.name !== 'mcp__yard__elicitation_result'
  )
    return call.input;
  if (call.kind !== 'permission')
    throw new Error('Reserved MCP hook requires runner authentication');
  if (
    call.input === null ||
    typeof call.input !== 'object' ||
    Array.isArray(call.input) ||
    (call.input as Record<string, unknown>)[MCP_HOOK_AUTHENTICATED_FIELD] !==
      true
  )
    throw new Error('Reserved MCP hook requires runner authentication');
  const input = { ...(call.input as Record<string, unknown>) };
  delete input[MCP_HOOK_AUTHENTICATED_FIELD];
  return input;
}

export function dispatchMcpPermission(
  gateway: McpPermissionGateway,
  ctx: TurnCtx,
  call: McpCall,
  sessionSkillsRoot?: string,
) {
  const input = verifiedHookInput(call);
  if (call.name === 'mcp__yard__elicitation')
    return gateway.requestMcpElicitation(ctx, call.id, input);
  if (call.name === 'mcp__yard__elicitation_result')
    return gateway.mcpElicitationResult(ctx, input);
  return gateway.permission(ctx, {
    tool: call.name ?? '',
    input: call.input,
    workdir: call.workdir,
    home: call.home,
    ...(sessionSkillsRoot ? { sessionSkillsRoot } : {}),
  });
}
