import { describe, expect, it } from 'bun:test';
import {
  compileWorkflowExpression,
  evaluateWorkflowExpression,
  renderWorkflowTemplate,
  validateWorkflowDefinition,
  type WorkflowDefinition,
} from './workflow';

const exampleDefinition: WorkflowDefinition = {
  version: 1,
  trigger: { kind: 'manual' },
  start: 'pesquisa',
  nodes: [
    {
      id: 'pesquisa',
      type: 'agent',
      agentId: 'agent-1',
      title: 'Pesquisar',
      criteria: ['Lista pronta'],
    },
    {
      id: 'checa',
      type: 'condition',
      expression: "steps.pesquisa.output.status == 'done'",
    },
    {
      id: 'resumo',
      type: 'agent',
      agentId: 'agent-1',
      title: 'Resumir',
      criteria: ['Resumo pronto'],
    },
    { id: 'espera', type: 'wait', mode: 'duration', seconds: 172_800 },
  ],
  edges: [
    { from: 'pesquisa', to: 'checa' },
    { from: 'checa', to: 'resumo', branch: 'true' },
    { from: 'checa', to: 'espera', branch: 'false' },
  ],
};

describe('workflow definition', () => {
  it('A1: accepts the example definition', () => {
    const result = validateWorkflowDefinition(exampleDefinition);
    expect(result).toEqual({ ok: true, value: exampleDefinition });
  });

  it('A1: rejects duplicated ids, orphan edges, branch outside a condition and bad expressions', () => {
    const broken = structuredClone(exampleDefinition) as unknown as {
      nodes: { id: string; expression?: string }[];
      edges: { from: string; to: string; branch?: string }[];
    };
    broken.nodes.push({
      id: 'pesquisa',
      type: 'wait',
      mode: 'duration',
      seconds: 5,
    } as never);
    broken.edges.push({ from: 'resumo', to: 'nada' });
    broken.edges.push({ from: 'pesquisa', to: 'resumo', branch: 'true' });
    broken.nodes[1]!.expression = 'steps.x ==';
    const result = validateWorkflowDefinition(broken);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join('\n')).toContain('duplicated node id: pesquisa');
    expect(result.errors.join('\n')).toContain(
      'edge points to unknown node: nada',
    );
    expect(result.errors.join('\n')).toContain(
      'only condition, decide and approval edges have a branch',
    );
    expect(result.errors.join('\n')).toContain('invalid expression in checa');
  });

  it('A1: rejects missing start, condition edges without branch and out-of-range waits', () => {
    const result = validateWorkflowDefinition({
      version: 1,
      trigger: { kind: 'cron', cron: 'nope', timezone: 'UTC' },
      start: 'x',
      nodes: [
        { id: 'c', type: 'condition', expression: 'true' },
        { id: 'w', type: 'wait', mode: 'duration', seconds: 0 },
      ],
      edges: [{ from: 'c', to: 'w' }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const text = result.errors.join('\n');
    expect(text).toContain('start node not found: x');
    expect(text).toContain('condition edges need a branch');
    expect(text).toContain('wait w must last between 1 second and 365 days');
    expect(text).toContain('invalid cron trigger');
  });

  it('A1: rejects values that are not objects', () => {
    expect(validateWorkflowDefinition(null).ok).toBe(false);
    expect(validateWorkflowDefinition({ version: 2 }).ok).toBe(false);
  });
});

describe('workflow layout (GUI-60)', () => {
  it('A4: accepts a layout with finite numbers for existing nodes', () => {
    const layout = { pesquisa: { x: 0, y: 0 }, checa: { x: 260, y: -12.5 } };
    expect(
      validateWorkflowDefinition({ ...exampleDefinition, layout }).ok,
    ).toBe(true);
  });

  it('A4: rejects non numeric coordinates and unknown node ids', () => {
    const bad = (layout: unknown) =>
      validateWorkflowDefinition({ ...exampleDefinition, layout });
    expect(bad({ pesquisa: { x: '1', y: 0 } })).toEqual({
      ok: false,
      errors: ['invalid layout for pesquisa'],
    });
    expect(bad({ pesquisa: { x: Number.NaN, y: 0 } }).ok).toBe(false);
    expect(bad({ fantasma: { x: 1, y: 2 } })).toEqual({
      ok: false,
      errors: ['invalid layout for fantasma'],
    });
    expect(bad([]).ok).toBe(false);
  });
});

describe('advanced nodes (GUI-52)', () => {
  const advanced: WorkflowDefinition = {
    version: 1,
    trigger: { kind: 'manual' },
    start: 'cada',
    errorWorkflowId: 'wf-erros',
    nodes: [
      {
        id: 'cada',
        type: 'forEach',
        items: 'input.lista',
        workflowId: 'wf-item',
        concurrency: 3,
        retry: { max: 2, delaySeconds: 60 },
        onError: 'continue',
      },
      { id: 'sub', type: 'subworkflow', workflowId: 'wf-sub', input: 'input' },
      { id: 'junta', type: 'join', mode: 'first' },
      { id: 'trata', type: 'condition', expression: 'input.errorCode != null' },
    ],
    edges: [
      { from: 'cada', to: 'sub' },
      { from: 'cada', to: 'junta' },
      { from: 'sub', to: 'junta' },
      { from: 'cada', to: 'trata', branch: 'error' },
    ],
  };

  it('A1: accepts forEach, subworkflow, join, retry, onError and an error edge', () => {
    expect(validateWorkflowDefinition(advanced)).toEqual({
      ok: true,
      value: advanced,
    });
  });

  it('A1: rejects bad concurrency, retry, error edges and join modes', () => {
    const errorsOf = (patch: (d: WorkflowDefinition) => void) => {
      const copy = structuredClone(advanced);
      patch(copy);
      const result = validateWorkflowDefinition(copy);
      return result.ok ? [] : result.errors;
    };
    expect(
      errorsOf((d) => {
        (d.nodes[0] as { concurrency: number }).concurrency = 21;
      }),
    ).toEqual(['forEach cada needs a concurrency between 1 and 20']);
    expect(
      errorsOf((d) => {
        (d.nodes[0] as { retry: { max: number } }).retry.max = 6;
      }),
    ).toEqual([
      'retry in cada needs max between 1 and 5 and delaySeconds between 1 and 86400',
    ]);
    expect(
      errorsOf((d) => {
        delete (d.nodes[0] as { onError?: string }).onError;
      }),
    ).toEqual(['error edges need onError continue on cada']);
    expect(
      errorsOf((d) => {
        (d.nodes[2] as { mode: string }).mode = 'some';
      }),
    ).toEqual(['join junta has an unknown mode']);
    expect(
      errorsOf((d) => {
        (d.nodes[1] as { workflowId: string }).workflowId = '';
      }),
    ).toEqual(['subworkflow sub needs a workflowId']);
  });
});

describe('AI, tool, approval and message nodes (GUI-68)', () => {
  const nodes68: WorkflowDefinition = {
    version: 1,
    trigger: { kind: 'manual' },
    start: 'decide',
    nodes: [
      {
        id: 'decide',
        type: 'decide',
        agentId: 'ag-1',
        question: 'O pedido é urgente?',
        options: [
          { id: 'rapido', label: 'Responder hoje' },
          { id: 'normal', label: 'Responder na semana' },
        ],
        input: 'input',
      },
      {
        id: 'busca',
        type: 'tool',
        agentId: 'ag-1',
        tool: 'github',
        input: 'input.repo',
        instructions: 'Liste as issues abertas',
      },
      {
        id: 'aprova',
        type: 'approval',
        title: 'Enviar resposta?',
        detail: 'Cliente {{ input.nome }}',
        timeoutSeconds: 3600,
      },
      {
        id: 'avisa',
        type: 'message',
        channel: 'app',
        to: 'ch-1',
        text: 'Aprovado para {{ input.nome }}',
      },
      {
        id: 'zap',
        type: 'message',
        channel: 'whatsapp',
        to: '5531999990000',
        text: 'Oi',
      },
    ],
    edges: [
      { from: 'decide', to: 'busca', branch: 'rapido' },
      { from: 'decide', to: 'aprova', branch: 'normal' },
      { from: 'busca', to: 'aprova' },
      { from: 'aprova', to: 'avisa', branch: 'approved' },
      { from: 'aprova', to: 'zap', branch: 'denied' },
    ],
  };
  const errorsOf = (patch: (d: WorkflowDefinition) => void) => {
    const copy = structuredClone(nodes68);
    patch(copy);
    const result = validateWorkflowDefinition(copy);
    return result.ok ? [] : result.errors;
  };
  type Loose = Record<string, unknown>;

  it('GUI-68 A1: accepts decide, tool, approval and message with named branches', () => {
    expect(validateWorkflowDefinition(nodes68)).toEqual({
      ok: true,
      value: nodes68,
    });
  });

  it('GUI-68 A1: rejects one option, unknown branches, bad timeout, unknown channel and bad template', () => {
    expect(
      errorsOf((d) => {
        (d.nodes[0] as Loose).options = [{ id: 'so', label: 'Só uma' }];
        d.edges = d.edges.filter((e) => e.from !== 'decide');
      }),
    ).toEqual(['decide decide needs between 2 and 6 options']);
    expect(
      errorsOf((d) => {
        d.edges[0] = { from: 'decide', to: 'busca' };
      }),
    ).toEqual(['edges from decide need the id of one of its options']);
    expect(
      errorsOf((d) => {
        d.edges[3] = { from: 'aprova', to: 'avisa', branch: 'talvez' };
      }),
    ).toEqual(['approval edges need branch approved or denied']);
    expect(
      errorsOf((d) => {
        (d.nodes[2] as Loose).timeoutSeconds = 30;
      }),
    ).toEqual(['approval aprova must expire between 60 seconds and 7 days']);
    expect(
      errorsOf((d) => {
        (d.nodes[3] as Loose).channel = 'email';
      }),
    ).toEqual(['message avisa has an unknown channel']);
    expect(
      errorsOf((d) => {
        (d.nodes[3] as Loose).text = 'Oi {{ input. }}';
      }),
    ).toEqual(['invalid template in avisa']);
    expect(
      errorsOf((d) => {
        (d.nodes[1] as Loose).tool = '';
      }),
    ).toEqual(['tool busca needs a tool name']);
    expect(
      errorsOf((d) => {
        d.edges.push({ from: 'busca', to: 'avisa', branch: 'rapido' });
      }),
    ).toEqual(['only condition, decide and approval edges have a branch']);
  });

  it('GUI-68: renders templates with the closed expression language', () => {
    const data = { input: { nome: 'Ana', itens: [1, 2] }, steps: {} };
    expect(
      renderWorkflowTemplate('Oi {{ input.nome }}, {{input.itens}}!', data),
    ).toBe('Oi Ana, [1,2]!');
    expect(renderWorkflowTemplate('Nada {{ input.falta }}.', data)).toBe(
      'Nada .',
    );
  });
});

describe('workflow expressions', () => {
  const data = {
    input: { total: 12, nome: 'Ana', itens: [{ ok: true }] },
    steps: { checa: { output: { result: false } } },
  };

  it('A2: evaluates comparisons, logic and paths', () => {
    expect(
      evaluateWorkflowExpression(
        'input.total > 10 && input.nome == "Ana"',
        data,
      ),
    ).toBe(true);
    expect(
      evaluateWorkflowExpression(
        'input.total <= 10 || !steps.checa.output.result',
        data,
      ),
    ).toBe(true);
    expect(evaluateWorkflowExpression('input.itens[0].ok', data)).toBe(true);
    expect(
      evaluateWorkflowExpression(
        "(input.total != 12) || input.nome == 'Bia'",
        data,
      ),
    ).toBe(false);
    expect(evaluateWorkflowExpression('input.total >= 12.5', data)).toBe(false);
  });

  it('A2: missing paths are null', () => {
    expect(evaluateWorkflowExpression('input.nada', data)).toBe(null);
    expect(evaluateWorkflowExpression('input.nada.mais == null', data)).toBe(
      true,
    );
    expect(evaluateWorkflowExpression('steps.outro.output.x', data)).toBe(null);
  });

  it('A2: never runs code or reaches prototypes', () => {
    expect(() => compileWorkflowExpression('process.exit(1)')).toThrow();
    expect(() => compileWorkflowExpression('input.constructor')).not.toThrow();
    expect(evaluateWorkflowExpression('input.constructor', data)).toBe(null);
    expect(evaluateWorkflowExpression('input.__proto__', data)).toBe(null);
    expect(() => compileWorkflowExpression('a = 1')).toThrow();
    expect(() => compileWorkflowExpression('`x`')).toThrow();
  });
});
