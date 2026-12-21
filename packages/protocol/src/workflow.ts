/** Definição de workflow (versão 1) e linguagem fechada de expressões. Spec: docs/specs/workflows/01-motor-duravel.md */

export type WorkflowTrigger =
  | { kind: 'manual' }
  | { kind: 'cron'; cron: string; timezone: string };

export type WorkflowAgentNode = {
  id: string;
  type: 'agent';
  agentId: string;
  title: string;
  description?: string;
  criteria: string[];
};
export type WorkflowConditionNode = {
  id: string;
  type: 'condition';
  expression: string;
};
export type WorkflowWaitNode =
  | { id: string; type: 'wait'; mode: 'duration'; seconds: number }
  | { id: string; type: 'wait'; mode: 'until'; at: string }
  | {
      id: string;
      type: 'wait';
      mode: 'event';
      event: string;
      timeoutSeconds?: number;
    };
export type WorkflowNode =
  | WorkflowAgentNode
  | WorkflowConditionNode
  | WorkflowWaitNode;
export type WorkflowEdge = {
  from: string;
  to: string;
  branch?: 'true' | 'false';
};
export type WorkflowLimits = { maxSteps?: number; dailyRuns?: number };
/** Posição de cada nó no canvas (GUI-60). O motor ignora. */
export type WorkflowLayout = Record<string, { x: number; y: number }>;
export type WorkflowDefinition = {
  version: 1;
  trigger: WorkflowTrigger;
  start: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  limits?: WorkflowLimits;
  layout?: WorkflowLayout;
};

export const WORKFLOW_DEFAULT_MAX_STEPS = 50;
export const WORKFLOW_MAX_STEPS_CEILING = 500;
export const WORKFLOW_DEFAULT_DAILY_RUNS = 20;
export const WORKFLOW_DAILY_RUNS_CEILING = 1000;
const MAX_WAIT_SECONDS = 365 * 24 * 60 * 60;
const ID_PATTERN = /^[a-z0-9_-]{1,40}$/;

export type WorkflowValidation =
  | { ok: true; value: WorkflowDefinition }
  | { ok: false; errors: string[] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown, max = 2000): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= min &&
  value <= max;

function validateTrigger(trigger: unknown, errors: string[]) {
  if (!isObject(trigger)) return void errors.push('trigger is required');
  if (trigger.kind === 'manual') return;
  if (trigger.kind === 'cron') {
    const fields =
      typeof trigger.cron === 'string' ? trigger.cron.trim().split(/\s+/) : [];
    if (
      fields.length !== 5 ||
      fields.some((field) => !/^[0-9*,/-]+$/.test(field))
    )
      errors.push('invalid cron trigger');
    if (!isText(trigger.timezone, 80))
      errors.push('cron trigger needs a timezone');
    return;
  }
  errors.push('unknown trigger kind');
}

function validateNode(node: unknown, errors: string[]): string | null {
  if (!isObject(node)) {
    errors.push('node must be an object');
    return null;
  }
  const id = node.id;
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    errors.push(`invalid node id: ${String(id)}`);
    return null;
  }
  if (node.type === 'agent') {
    if (!isText(node.agentId, 200)) errors.push(`agent ${id} needs an agentId`);
    if (!isText(node.title, 200)) errors.push(`agent ${id} needs a title`);
    if (node.description !== undefined && typeof node.description !== 'string')
      errors.push(`agent ${id} has an invalid description`);
    if (
      !Array.isArray(node.criteria) ||
      node.criteria.length === 0 ||
      !node.criteria.every((item) => isText(item, 500))
    )
      errors.push(`agent ${id} needs at least one acceptance criterion`);
  } else if (node.type === 'condition') {
    try {
      compileWorkflowExpression(String(node.expression ?? ''));
    } catch {
      errors.push(`invalid expression in ${id}`);
    }
  } else if (node.type === 'wait') {
    if (node.mode === 'duration') {
      if (!isInt(node.seconds, 1, MAX_WAIT_SECONDS))
        errors.push(`wait ${id} must last between 1 second and 365 days`);
    } else if (node.mode === 'until') {
      if (typeof node.at !== 'string' || Number.isNaN(Date.parse(node.at)))
        errors.push(`wait ${id} needs a valid date`);
    } else if (node.mode === 'event') {
      if (!isText(node.event, 120))
        errors.push(`wait ${id} needs an event name`);
      if (
        node.timeoutSeconds !== undefined &&
        !isInt(node.timeoutSeconds, 1, MAX_WAIT_SECONDS)
      )
        errors.push(`wait ${id} must last between 1 second and 365 days`);
    } else errors.push(`wait ${id} has an unknown mode`);
  } else errors.push(`node ${id} has an unknown type`);
  return id;
}

export function validateWorkflowDefinition(input: unknown): WorkflowValidation {
  const errors: string[] = [];
  if (!isObject(input) || input.version !== 1)
    return {
      ok: false,
      errors: ['definition must be an object with version 1'],
    };
  validateTrigger(input.trigger, errors);
  const nodes = Array.isArray(input.nodes) ? input.nodes : [];
  if (!nodes.length) errors.push('definition needs at least one node');
  if (nodes.length > 200) errors.push('definition has more than 200 nodes');
  const types = new Map<string, unknown>();
  for (const node of nodes) {
    const id = validateNode(node, errors);
    if (!id) continue;
    if (types.has(id)) errors.push(`duplicated node id: ${id}`);
    types.set(id, (node as Record<string, unknown>).type);
  }
  if (typeof input.start !== 'string' || !types.has(input.start))
    errors.push(`start node not found: ${String(input.start)}`);
  const edges = Array.isArray(input.edges) ? input.edges : [];
  if (!Array.isArray(input.edges)) errors.push('edges must be a list');
  for (const edge of edges) {
    if (
      !isObject(edge) ||
      typeof edge.from !== 'string' ||
      typeof edge.to !== 'string'
    ) {
      errors.push('edge needs from and to');
      continue;
    }
    for (const end of [edge.from, edge.to])
      if (!types.has(end)) errors.push(`edge points to unknown node: ${end}`);
    const fromCondition = types.get(edge.from) === 'condition';
    if (fromCondition && edge.branch !== 'true' && edge.branch !== 'false')
      errors.push('condition edges need a branch');
    if (!fromCondition && edge.branch !== undefined)
      errors.push('only condition edges have a branch');
  }
  if (input.layout !== undefined) {
    const layout = input.layout;
    if (!isObject(layout) || Array.isArray(layout))
      errors.push('layout must be an object');
    else
      for (const [id, point] of Object.entries(layout))
        if (
          !types.has(id) ||
          !isObject(point) ||
          !Number.isFinite(point.x) ||
          !Number.isFinite(point.y)
        )
          errors.push(`invalid layout for ${id}`);
  }
  if (input.limits !== undefined) {
    const limits = input.limits;
    if (!isObject(limits)) errors.push('limits must be an object');
    else {
      if (
        limits.maxSteps !== undefined &&
        !isInt(limits.maxSteps, 1, WORKFLOW_MAX_STEPS_CEILING)
      )
        errors.push(
          `maxSteps must be between 1 and ${WORKFLOW_MAX_STEPS_CEILING}`,
        );
      if (
        limits.dailyRuns !== undefined &&
        !isInt(limits.dailyRuns, 1, WORKFLOW_DAILY_RUNS_CEILING)
      )
        errors.push(
          `dailyRuns must be between 1 and ${WORKFLOW_DAILY_RUNS_CEILING}`,
        );
    }
  }
  return errors.length
    ? { ok: false, errors }
    : { ok: true, value: input as WorkflowDefinition };
}

// ---------------------------------------------------------------- expressões

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'str'; value: string }
  | { kind: 'id'; value: string }
  | { kind: 'op'; value: string };

export type WorkflowExpression =
  | { kind: 'lit'; value: unknown }
  | { kind: 'path'; parts: (string | number)[] }
  | { kind: 'not'; value: WorkflowExpression }
  | {
      kind: 'bin';
      op: string;
      left: WorkflowExpression;
      right: WorkflowExpression;
    };

const OPERATORS = [
  '&&',
  '||',
  '==',
  '!=',
  '>=',
  '<=',
  '>',
  '<',
  '!',
  '(',
  ')',
  '.',
  '[',
  ']',
];

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index]!;
    if (/\s/.test(char)) {
      index++;
      continue;
    }
    if (/[0-9]/.test(char)) {
      const match = /^\d+(\.\d+)?/.exec(source.slice(index))!;
      tokens.push({ kind: 'num', value: Number(match[0]) });
      index += match[0].length;
      continue;
    }
    if (char === '"' || char === "'") {
      let value = '';
      index++;
      while (index < source.length && source[index] !== char) {
        if (source[index] === '\\' && index + 1 < source.length) index++;
        value += source[index];
        index++;
      }
      if (source[index] !== char) throw new Error('Unterminated string');
      index++;
      tokens.push({ kind: 'str', value });
      continue;
    }
    if (/[A-Za-z_$]/.test(char)) {
      const match = /^[A-Za-z_$][A-Za-z0-9_$-]*/.exec(source.slice(index))!;
      tokens.push({ kind: 'id', value: match[0] });
      index += match[0].length;
      continue;
    }
    const op = OPERATORS.find((candidate) =>
      source.startsWith(candidate, index),
    );
    if (!op) throw new Error(`Unexpected character: ${char}`);
    tokens.push({ kind: 'op', value: op });
    index += op.length;
  }
  return tokens;
}

/** Compila a expressão ou lança erro. Não há chamadas de função nem atribuição. */
export function compileWorkflowExpression(source: string): WorkflowExpression {
  if (source.length > 1000) throw new Error('Expression too long');
  const tokens = tokenize(source);
  let position = 0;
  const peek = () => tokens[position];
  const isOp = (value: string) => {
    const token = peek();
    return token?.kind === 'op' && token.value === value;
  };
  const expect = (value: string) => {
    if (!isOp(value)) throw new Error(`Expected ${value}`);
    position++;
  };
  const primary = (): WorkflowExpression => {
    const token = peek();
    if (!token) throw new Error('Unexpected end');
    if (isOp('(')) {
      position++;
      const inner = or();
      expect(')');
      return inner;
    }
    position++;
    if (token.kind === 'num' || token.kind === 'str')
      return { kind: 'lit', value: token.value };
    if (token.kind === 'id') {
      if (token.value === 'true') return { kind: 'lit', value: true };
      if (token.value === 'false') return { kind: 'lit', value: false };
      if (token.value === 'null') return { kind: 'lit', value: null };
      const parts: (string | number)[] = [token.value];
      for (;;) {
        if (isOp('.')) {
          position++;
          const next = peek();
          if (next?.kind !== 'id')
            throw new Error('Expected a name after the dot');
          position++;
          parts.push(next.value);
        } else if (isOp('[')) {
          position++;
          const next = peek();
          if (next?.kind !== 'num' && next?.kind !== 'str')
            throw new Error('Expected an index');
          position++;
          parts.push(next.value);
          expect(']');
        } else break;
      }
      if (isOp('(')) throw new Error('Function calls are not allowed');
      return { kind: 'path', parts };
    }
    throw new Error(`Unexpected token: ${token.value}`);
  };
  const unary = (): WorkflowExpression => {
    if (isOp('!')) {
      position++;
      return { kind: 'not', value: unary() };
    }
    return primary();
  };
  const comparison = (): WorkflowExpression => {
    const left = unary();
    const token = peek();
    if (
      token?.kind === 'op' &&
      ['==', '!=', '>', '>=', '<', '<='].includes(token.value)
    ) {
      position++;
      return { kind: 'bin', op: token.value, left, right: unary() };
    }
    return left;
  };
  const and = (): WorkflowExpression => {
    let left = comparison();
    while (isOp('&&')) {
      position++;
      left = { kind: 'bin', op: '&&', left, right: comparison() };
    }
    return left;
  };
  const or = (): WorkflowExpression => {
    let left = and();
    while (isOp('||')) {
      position++;
      left = { kind: 'bin', op: '||', left, right: and() };
    }
    return left;
  };
  if (!tokens.length) throw new Error('Empty expression');
  const tree = or();
  if (position !== tokens.length) throw new Error('Unexpected trailing tokens');
  return tree;
}

function readPath(data: unknown, parts: (string | number)[]): unknown {
  let current: unknown = data;
  for (const part of parts) {
    if (current === null || typeof current !== 'object') return null;
    const key = String(part);
    if (!Object.hasOwn(current, key)) return null;
    current = (current as Record<string, unknown>)[key];
  }
  return current === undefined ? null : current;
}

function truthy(value: unknown) {
  return (
    value !== null &&
    value !== undefined &&
    value !== false &&
    value !== 0 &&
    value !== ''
  );
}

function run(expression: WorkflowExpression, data: unknown): unknown {
  switch (expression.kind) {
    case 'lit':
      return expression.value;
    case 'path':
      return readPath(data, expression.parts);
    case 'not':
      return !truthy(run(expression.value, data));
    case 'bin': {
      if (expression.op === '&&')
        return (
          truthy(run(expression.left, data)) &&
          truthy(run(expression.right, data))
        );
      if (expression.op === '||')
        return (
          truthy(run(expression.left, data)) ||
          truthy(run(expression.right, data))
        );
      const left = run(expression.left, data);
      const right = run(expression.right, data);
      if (expression.op === '==')
        return JSON.stringify(left) === JSON.stringify(right);
      if (expression.op === '!=')
        return JSON.stringify(left) !== JSON.stringify(right);
      const comparable =
        (typeof left === 'number' && typeof right === 'number') ||
        (typeof left === 'string' && typeof right === 'string');
      if (!comparable) return false;
      const a = left as number | string;
      const b = right as number | string;
      if (expression.op === '>') return a > b;
      if (expression.op === '>=') return a >= b;
      if (expression.op === '<') return a < b;
      return a <= b;
    }
  }
}

export function evaluateWorkflowExpression(
  source: string | WorkflowExpression,
  data: unknown,
): unknown {
  return run(
    typeof source === 'string' ? compileWorkflowExpression(source) : source,
    data,
  );
}
