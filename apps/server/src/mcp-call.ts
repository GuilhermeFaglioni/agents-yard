import type { createToolGateway, TurnCtx } from '@agents-yard/engine';
import type { McpCall } from '@agents-yard/protocol';

type McpPermissionGateway = Pick<
  ReturnType<typeof createToolGateway>,
  'permission' | 'requestMcpElicitation' | 'mcpElicitationResult'
>;

export function dispatchMcpPermission(
  gateway: McpPermissionGateway,
  ctx: TurnCtx,
  call: McpCall,
  sessionSkillsRoot?: string,
) {
  if (call.name === 'mcp__yard__elicitation')
    return gateway.requestMcpElicitation(ctx, call.id, call.input);
  if (call.name === 'mcp__yard__elicitation_result')
    return gateway.mcpElicitationResult(ctx, call.input);
  return gateway.permission(ctx, {
    tool: call.name ?? '',
    input: call.input,
    workdir: call.workdir,
    home: call.home,
    ...(sessionSkillsRoot ? { sessionSkillsRoot } : {}),
  });
}
