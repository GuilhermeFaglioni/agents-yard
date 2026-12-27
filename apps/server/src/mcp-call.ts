import type { createToolGateway, TurnCtx } from '@agents-yard/engine';
import type { McpCall } from '@agents-yard/protocol';

type McpPermissionGateway = Pick<
  ReturnType<typeof createToolGateway>,
  'permission' | 'requestMcpElicitation' | 'mcpElicitationResult'
>;

const HOOK_NAMES = ['mcp__yard__elicitation', 'mcp__yard__elicitation_result'];

/**
 * O runner só usa este formato de id depois de conferir o segredo do hook (R14). O agente escolhe o conteúdo da
 * chamada, nunca o id do quadro; um runner antigo monta sempre `<turno>-<n>`.
 */
export function isAuthenticatedMcpHook(call: {
  id?: unknown;
  turnId?: unknown;
  kind?: unknown;
  name?: unknown;
}) {
  return (
    call.kind === 'permission' &&
    typeof call.name === 'string' &&
    HOOK_NAMES.includes(call.name) &&
    typeof call.id === 'string' &&
    call.id.startsWith(`hook:${call.turnId}-`)
  );
}

export function dispatchMcpPermission(
  gateway: McpPermissionGateway,
  ctx: TurnCtx,
  call: McpCall,
  sessionSkillsRoot?: string,
  isActive?: () => boolean,
) {
  if (HOOK_NAMES.includes(call.name ?? '') && !isAuthenticatedMcpHook(call))
    throw new Error('Reserved MCP hook requires runner authentication');
  if (call.name === 'mcp__yard__elicitation')
    return gateway.requestMcpElicitation(ctx, call.id, call.input, isActive);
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
