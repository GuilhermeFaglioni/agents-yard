/**
 * Editor em canvas dos workflows (GUI-60). Spec: docs/specs/workflows/03-editor-em-canvas.md.
 * Mexe no mesmo grafo que o editor em lista; o painel ao lado configura o nó escolhido e mostra o último resultado.
 */
import type { WorkflowEdge, WorkflowNode } from '@agents-yard/protocol';
import {
  Background,
  type Connection,
  Controls,
  type Edge,
  type EdgeChange,
  Handle,
  type Node,
  type NodeChange,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { LayoutGrid, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentDTO } from '../chat/types';
import { Button } from '../ui/Button';
import { Tag } from '../ui/Tag';
import {
  addNode,
  autoLayout,
  COLUMN,
  type ConnectReason,
  connect,
  disconnect,
  edgeKey,
  moveNode,
  type NodeKind,
  nodeStatuses,
  removeNode,
  setStart,
  updateNode,
  type WorkflowGraph,
} from './graph';
import {
  json,
  NodeFields,
  STEP_ICON,
  STEP_LABEL,
  TONE,
  type WorkflowOption,
} from './parts';
import type { WorkflowStepDTO, WorkflowStepStatus } from './types';

type NodeData = {
  node: WorkflowNode;
  title: string;
  typeLabel: string;
  status: WorkflowStepStatus | undefined;
  statusLabel: string | undefined;
  isStart: boolean;
  startLabel: string;
  yesLabel: string;
  noLabel: string;
  errorLabel: string;
};
type Branch = 'true' | 'false' | 'error' | undefined;
type FlowNode = Node<NodeData, 'wf'>;

const DELETE_KEYS = ['Delete', 'Backspace'];
const FIT_VIEW = { maxZoom: 1, padding: 0.2 };
const PRO = { hideAttribution: true };
const KINDS: NodeKind[] = [
  'agent',
  'wait',
  'condition',
  'forEach',
  'subworkflow',
  'join',
];
const ADD_LABEL = {
  agent: 'wfAddAgent',
  wait: 'wfAddWait',
  condition: 'wfAddCondition',
  forEach: 'wfAddForEach',
  subworkflow: 'wfAddSubworkflow',
  join: 'wfAddJoin',
} as const;

function WfNode({ data, selected }: NodeProps<FlowNode>) {
  const Icon = STEP_ICON[data.node.type];
  return (
    <div
      className={`ay-wf-node ${data.node.type} ${data.status ?? ''} ${selected ? 'selected' : ''}`}
    >
      <Handle type="target" position={Position.Left} id="in" />
      <div className="ay-wf-node-head">
        <Icon size={14} aria-hidden="true" />
        <span>{data.typeLabel}</span>
        {data.isStart && <Tag tone="accent">{data.startLabel}</Tag>}
      </div>
      <strong className="ay-wf-node-title">{data.title}</strong>
      {data.status && data.statusLabel && (
        <Tag tone={TONE[data.status]}>{data.statusLabel}</Tag>
      )}
      {data.node.type === 'condition' ? (
        <>
          <Handle
            type="source"
            position={Position.Right}
            id="true"
            className="ay-wf-handle yes"
            style={{ top: '32%' }}
          />
          <span className="ay-wf-handle-label yes" aria-hidden="true">
            {data.yesLabel}
          </span>
          <Handle
            type="source"
            position={Position.Right}
            id="false"
            className="ay-wf-handle no"
            style={{ top: '72%' }}
          />
          <span className="ay-wf-handle-label no" aria-hidden="true">
            {data.noLabel}
          </span>
        </>
      ) : (
        <Handle type="source" position={Position.Right} id="out" />
      )}
      {data.node.onError === 'continue' && (
        <>
          <Handle
            type="source"
            position={Position.Bottom}
            id="error"
            className="ay-wf-handle error"
          />
          <span className="ay-wf-handle-label error" aria-hidden="true">
            {data.errorLabel}
          </span>
        </>
      )}
    </div>
  );
}
const nodeTypes = { wf: WfNode };

export function WorkflowCanvas(props: {
  graph: WorkflowGraph;
  setGraph: (update: (g: WorkflowGraph) => WorkflowGraph) => void;
  agents: AgentDTO[];
  disabled: boolean;
  steps: WorkflowStepDTO[];
  workflows?: WorkflowOption[];
}) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

function CanvasInner({
  graph,
  setGraph,
  agents,
  disabled,
  steps,
  workflows = [],
}: {
  graph: WorkflowGraph;
  setGraph: (update: (g: WorkflowGraph) => WorkflowGraph) => void;
  agents: AgentDTO[];
  disabled: boolean;
  steps: WorkflowStepDTO[];
  workflows?: WorkflowOption[];
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedEdges, setSelectedEdges] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState('');
  const statuses = useMemo(() => nodeStatuses(steps), [steps]);
  const { fitView } = useReactFlow();
  const count = graph.nodes.length;
  // Enquadra de novo quando nós entram ou saem (carregar, adicionar, apagar).
  useEffect(() => {
    if (!count) return;
    const frame = requestAnimationFrame(() => void fitView(FIT_VIEW));
    return () => cancelAnimationFrame(frame);
  }, [count, fitView]);
  const lastStep = (nodeId: string) =>
    steps.filter((s) => s.nodeId === nodeId).sort((a, b) => b.seq - a.seq)[0];

  const titleOf = (node: WorkflowNode) => {
    if (node.type === 'agent') return node.title.trim() || node.id;
    if (node.type === 'condition') return node.expression;
    if (node.type === 'forEach') return node.items;
    if (node.type === 'subworkflow')
      return workflows.find((w) => w.id === node.workflowId)?.name ?? node.id;
    if (node.type === 'join')
      return node.mode === 'first' ? t('wfJoinFirst') : t('wfJoinAll');
    if (node.mode === 'duration')
      return t('wfWaitTitle', { hours: +(node.seconds / 3600).toFixed(2) });
    return node.mode === 'until' ? node.at : node.event;
  };

  const nodes: FlowNode[] = graph.nodes.map((node) => {
    const status = statuses[node.id];
    const isStart = graph.start === node.id;
    const typeLabel = t(STEP_LABEL[node.type]);
    const title = titleOf(node);
    const statusLabel = status ? t(`wfStatus_${status}`) : undefined;
    return {
      id: node.id,
      type: 'wf',
      position: graph.layout[node.id] ?? { x: 0, y: 0 },
      initialWidth: 220,
      initialHeight: 96,
      selected: selected === node.id,
      draggable: !disabled,
      connectable: !disabled,
      deletable: !disabled,
      ariaLabel: [
        typeLabel,
        title,
        isStart ? t('wfStartBadge') : '',
        statusLabel ?? '',
      ]
        .filter(Boolean)
        .join(' · '),
      data: {
        node,
        title,
        typeLabel,
        status,
        statusLabel,
        isStart,
        startLabel: t('wfStartBadge'),
        yesLabel: t('wfBranchYes'),
        noLabel: t('wfBranchNo'),
        errorLabel: t('wfBranchError'),
      },
    };
  });
  const edges: Edge[] = graph.edges.map((e) => ({
    id: edgeKey(e),
    source: e.from,
    target: e.to,
    sourceHandle: e.branch ?? 'out',
    targetHandle: 'in',
    selected: selectedEdges.has(edgeKey(e)),
    deletable: !disabled,
    className: e.branch ? `ay-wf-edge ${e.branch}` : 'ay-wf-edge',
    animated: statuses[e.from] === 'succeeded' && statuses[e.to] === 'pending',
    ariaLabel: t('wfEdgeLabel', { from: e.from, to: e.to }),
  }));

  const fail = (reason: ConnectReason) => setNotice(t(`wfConnect_${reason}`));
  const link = (edge: WorkflowEdge) => {
    const result = connect(graph, edge);
    if (!result.ok) return fail(result.reason);
    setNotice('');
    setGraph(() => result.graph);
  };

  const onNodesChange = (changes: NodeChange<FlowNode>[]) => {
    for (const c of changes) {
      if (c.type === 'position' && c.position && !disabled) {
        const to = c.position;
        setGraph((g) => moveNode(g, c.id, to));
      } else if (c.type === 'select') {
        if (c.selected) setSelected(c.id);
        else setSelected((cur) => (cur === c.id ? null : cur));
      } else if (c.type === 'remove' && !disabled) {
        setGraph((g) => removeNode(g, c.id));
        setSelected((cur) => (cur === c.id ? null : cur));
      }
    }
  };
  const onEdgesChange = (changes: EdgeChange[]) => {
    for (const c of changes) {
      if (c.type === 'select')
        setSelectedEdges((cur) => {
          const next = new Set(cur);
          if (c.selected) next.add(c.id);
          else next.delete(c.id);
          return next;
        });
      else if (c.type === 'remove' && !disabled) {
        const edge = graph.edges.find((e) => edgeKey(e) === c.id);
        if (edge) setGraph((g) => disconnect(g, edge));
      }
    }
  };
  const onConnect = (c: Connection) => {
    const branch =
      c.sourceHandle === 'true' ||
      c.sourceHandle === 'false' ||
      c.sourceHandle === 'error'
        ? c.sourceHandle
        : undefined;
    link({ from: c.source, to: c.target, ...(branch ? { branch } : {}) });
  };

  const add = (
    kind: NodeKind,
    after?: { from: string; branch?: Exclude<Branch, undefined> },
  ) => {
    const origin = after ? graph.layout[after.from] : undefined;
    const shift =
      after?.branch === 'false' || after?.branch === 'error'
        ? 140
        : after?.branch
          ? -40
          : 0;
    const at = origin
      ? { x: origin.x + COLUMN, y: origin.y + shift }
      : undefined;
    const { graph: next, id } = addNode(graph, kind, at);
    const linked = after ? connect(next, { to: id, ...after }) : null;
    setGraph(() => (linked?.ok ? linked.graph : next));
    setSelected(id);
  };

  const node = graph.nodes.find((n) => n.id === selected) ?? null;
  return (
    <div className="ay-wf-canvas-wrap">
      <section aria-label={t('wfCanvasLabel')} className="ay-wf-canvas">
        {!disabled && (
          <div
            className="ay-wf-canvas-tools"
            role="toolbar"
            aria-label={t('wfAddLabel')}
          >
            {KINDS.map((kind) => (
              <Button key={kind} size="sm" onClick={() => add(kind)}>
                + {t(ADD_LABEL[kind])}
              </Button>
            ))}
            <span className="grow" />
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setGraph((g) => autoLayout(g, true));
                requestAnimationFrame(() => void fitView(FIT_VIEW));
              }}
            >
              <LayoutGrid size={14} aria-hidden="true" /> {t('wfArrange')}
            </Button>
          </div>
        )}
        <p className="sr-only">{t('wfCanvasHelp')}</p>
        <p className="ay-wf-canvas-notice" role="status" aria-live="polite">
          {notice}
        </p>
        <div className="ay-wf-flow">
          <ReactFlow<FlowNode, Edge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_e, n) => setSelected(n.id)}
            onPaneClick={() => setSelected(null)}
            nodesDraggable={!disabled}
            nodesConnectable={!disabled}
            elementsSelectable
            deleteKeyCode={disabled ? null : DELETE_KEYS}
            fitView
            fitViewOptions={FIT_VIEW}
            minZoom={0.3}
            proOptions={PRO}
          >
            <Background gap={20} />
            <Controls showInteractive={false} />
          </ReactFlow>
          {graph.nodes.length === 0 && (
            <p className="ay-wf-canvas-empty muted">{t('wfCanvasEmpty')}</p>
          )}
        </div>
      </section>
      {node && (
        <NodePanel
          node={node}
          graph={graph}
          setGraph={setGraph}
          agents={agents}
          workflows={workflows}
          disabled={disabled}
          last={lastStep(node.id)}
          onAdd={add}
          onLink={link}
          onRemove={() => {
            setGraph((g) => removeNode(g, node.id));
            setSelected(null);
          }}
        />
      )}
    </div>
  );
}

function NodePanel({
  node,
  graph,
  setGraph,
  agents,
  workflows,
  disabled,
  last,
  onAdd,
  onLink,
  onRemove,
}: {
  node: WorkflowNode;
  graph: WorkflowGraph;
  setGraph: (update: (g: WorkflowGraph) => WorkflowGraph) => void;
  agents: AgentDTO[];
  workflows: WorkflowOption[];
  disabled: boolean;
  last: WorkflowStepDTO | undefined;
  onAdd: (
    kind: NodeKind,
    after: { from: string; branch?: Exclude<Branch, undefined> },
  ) => void;
  onLink: (edge: WorkflowEdge) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const label = t(STEP_LABEL[node.type]);
  const outs = graph.edges.filter((e) => e.from === node.id);
  const others = graph.nodes.filter((n) => n.id !== node.id);
  const branches: Branch[] = [
    ...(node.type === 'condition' ? (['true', 'false'] as const) : [undefined]),
    ...(node.onError === 'continue' ? (['error'] as const) : []),
  ];
  const branchName = (b: Branch) =>
    b === 'true'
      ? t('wfBranchYes')
      : b === 'false'
        ? t('wfBranchNo')
        : b === 'error'
          ? t('wfBranchError')
          : '';
  const suffix = (b: Branch) => (b ? ` · ${branchName(b)}` : '');
  return (
    <aside className="ay-wf-panel" aria-label={`${label} ${node.id}`}>
      <div className="ay-wf-step-head">
        <strong>{label}</strong>
        <code className="muted">{node.id}</code>
        <span className="grow" />
        {graph.start === node.id ? (
          <Tag tone="accent">{t('wfStartBadge')}</Tag>
        ) : (
          !disabled && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setGraph((g) => setStart(g, node.id))}
            >
              {t('wfSetStart')}
            </Button>
          )
        )}
      </div>
      <NodeFields
        node={node}
        patch={(p) => setGraph((g) => updateNode(g, node.id, p))}
        agents={agents}
        workflows={workflows}
        disabled={disabled}
      />
      <h4>{t('wfLinks')}</h4>
      {outs.length === 0 && <p className="muted">{t('wfNoLinks')}</p>}
      <ul className="ay-wf-links">
        {outs.map((e) => (
          <li key={edgeKey(e)}>
            <span>
              {branchName(e.branch) && `${branchName(e.branch)} → `}
              {e.to}
            </span>
            {!disabled && (
              <button
                type="button"
                className="ay-icon-btn"
                aria-label={t('wfUnlink', { to: e.to })}
                onClick={() => setGraph((g) => disconnect(g, e))}
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!disabled && (
        <>
          {branches.map((b) => (
            <label key={b ?? 'out'} className="ay-label">
              {t('wfConnectTo')}
              {suffix(b)}
              <select
                className="ay-field"
                value=""
                onChange={(e) =>
                  e.target.value &&
                  onLink({
                    from: node.id,
                    to: e.target.value,
                    ...(b ? { branch: b } : {}),
                  })
                }
              >
                <option value="">{t('wfConnectPick')}</option>
                {others.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.id}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <fieldset className="ay-wf-add">
            <legend>{t('wfAddAfter')}</legend>
            {branches.flatMap((b) =>
              KINDS.map((kind) => (
                <Button
                  key={`${b}-${kind}`}
                  size="sm"
                  onClick={() =>
                    onAdd(kind, { from: node.id, ...(b ? { branch: b } : {}) })
                  }
                >
                  {t(ADD_LABEL[kind])}
                  {suffix(b)}
                </Button>
              )),
            )}
          </fieldset>
        </>
      )}
      <h4>{t('wfLastResult')}</h4>
      {last ? (
        <div className="ay-wf-last">
          <Tag tone={TONE[last.status]}>{t(`wfStatus_${last.status}`)}</Tag>
          {last.errorCode && (
            <p className="ay-error">{t('wfError', { code: last.errorCode })}</p>
          )}
          <pre>{json(last.output)}</pre>
        </div>
      ) : (
        <p className="muted">{t('wfNoResult')}</p>
      )}
      {!disabled && (
        <Button size="sm" variant="danger" onClick={onRemove}>
          {t('wfRemoveNode')}
        </Button>
      )}
    </aside>
  );
}
