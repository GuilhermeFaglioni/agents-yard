/** Peças comuns do editor em lista (GUI-51) e do canvas (GUI-60). */
import type { WorkflowNode } from '@agents-yard/protocol';
import {
  Bot,
  GitBranch,
  GitMerge,
  Hourglass,
  Repeat,
  Workflow as WorkflowIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AgentDTO } from '../chat/types';
import type { TagTone } from '../ui/Tag';
import type { WorkflowRunDTO, WorkflowStepStatus } from './types';

export const STEP_ICON = {
  agent: Bot,
  wait: Hourglass,
  condition: GitBranch,
  forEach: Repeat,
  subworkflow: WorkflowIcon,
  join: GitMerge,
};
export const TONE: Record<
  WorkflowRunDTO['status'] | WorkflowStepStatus,
  TagTone
> = {
  running: 'info',
  pending: 'info',
  waiting: 'warn',
  succeeded: 'ok',
  failed: 'danger',
  skipped: 'accent',
  canceled: 'accent',
};
export const STEP_LABEL = {
  agent: 'wfStepAgent',
  wait: 'wfStepWait',
  condition: 'wfStepCondition',
  forEach: 'wfStepForEach',
  subworkflow: 'wfStepSubworkflow',
  join: 'wfStepJoin',
} as const;
export type WorkflowOption = { id: string; name: string };

export function json(value: unknown) {
  return JSON.stringify(value ?? null, null, 2);
}

/** Campos de configuração de um nó (Agente, Esperar, Condição). */
export function NodeFields({
  node,
  patch,
  agents,
  workflows = [],
  disabled,
}: {
  node: WorkflowNode;
  patch: (p: Record<string, unknown>) => void;
  agents: AgentDTO[];
  workflows?: WorkflowOption[];
  disabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="ay-stack-form">
      {node.type === 'agent' && (
        <>
          <label className="ay-label">
            {t('wfAgent')}
            <select
              className="ay-field"
              value={node.agentId}
              disabled={disabled}
              onChange={(e) => patch({ agentId: e.target.value })}
            >
              <option value="">{t('wfAgentPick')}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="ay-label">
            {t('wfTaskTitle')}
            <input
              className="ay-field"
              value={node.title}
              disabled={disabled}
              onChange={(e) => patch({ title: e.target.value })}
            />
          </label>
          <label className="ay-label">
            {t('wfCriteria')}
            <textarea
              className="ay-field"
              rows={2}
              value={node.criteria.join('\n')}
              disabled={disabled}
              onChange={(e) => patch({ criteria: e.target.value.split('\n') })}
            />
          </label>
        </>
      )}
      {node.type === 'wait' && node.mode === 'duration' && (
        <label className="ay-label">
          {t('wfWaitHours')}
          <input
            className="ay-field"
            type="number"
            min={0.01}
            step="any"
            value={node.seconds / 3600}
            disabled={disabled}
            onChange={(e) =>
              patch({ seconds: Math.round(Number(e.target.value) * 3600) })
            }
          />
        </label>
      )}
      {node.type === 'condition' && (
        <label className="ay-label">
          {t('wfExpression')}
          <input
            className="ay-field"
            value={node.expression}
            disabled={disabled}
            onChange={(e) => patch({ expression: e.target.value })}
          />
        </label>
      )}
      {(node.type === 'forEach' || node.type === 'subworkflow') && (
        <label className="ay-label">
          {t('wfSubworkflow')}
          <select
            className="ay-field"
            value={node.workflowId}
            disabled={disabled}
            onChange={(e) => patch({ workflowId: e.target.value })}
          >
            <option value="">{t('wfSubworkflowPick')}</option>
            {node.workflowId &&
              !workflows.some((w) => w.id === node.workflowId) && (
                <option value={node.workflowId}>{node.workflowId}</option>
              )}
            {workflows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {node.type === 'forEach' && (
        <>
          <label className="ay-label">
            {t('wfItems')}
            <input
              className="ay-field"
              value={node.items}
              disabled={disabled}
              onChange={(e) => patch({ items: e.target.value })}
            />
          </label>
          <label className="ay-label">
            {t('wfConcurrency')}
            <input
              className="ay-field"
              type="number"
              min={1}
              max={20}
              value={node.concurrency}
              disabled={disabled}
              onChange={(e) =>
                patch({
                  concurrency: Math.min(
                    20,
                    Math.max(1, Math.round(Number(e.target.value) || 1)),
                  ),
                })
              }
            />
          </label>
        </>
      )}
      {node.type === 'subworkflow' && (
        <label className="ay-label">
          {t('wfSubInput')}
          <input
            className="ay-field"
            value={node.input ?? ''}
            placeholder="input"
            disabled={disabled}
            onChange={(e) =>
              patch({
                input: e.target.value.trim() ? e.target.value : undefined,
              })
            }
          />
        </label>
      )}
      {node.type === 'join' && (
        <label className="ay-label">
          {t('wfJoinMode')}
          <select
            className="ay-field"
            value={node.mode}
            disabled={disabled}
            onChange={(e) => patch({ mode: e.target.value })}
          >
            <option value="all">{t('wfJoinAll')}</option>
            <option value="first">{t('wfJoinFirst')}</option>
          </select>
        </label>
      )}
      <fieldset className="ay-wf-errors">
        <legend>{t('wfOnFailure')}</legend>
        <label className="ay-label">
          {t('wfRetryMax')}
          <input
            className="ay-field"
            type="number"
            min={0}
            max={5}
            value={node.retry?.max ?? 0}
            disabled={disabled}
            onChange={(e) => {
              const max = Math.min(
                5,
                Math.max(0, Math.round(Number(e.target.value) || 0)),
              );
              patch({
                retry: max
                  ? { max, delaySeconds: node.retry?.delaySeconds ?? 60 }
                  : undefined,
              });
            }}
          />
        </label>
        {node.retry && (
          <label className="ay-label">
            {t('wfRetryDelay')}
            <input
              className="ay-field"
              type="number"
              min={1}
              max={86400}
              value={node.retry.delaySeconds}
              disabled={disabled}
              onChange={(e) =>
                patch({
                  retry: {
                    max: node.retry?.max ?? 1,
                    delaySeconds: Math.min(
                      86400,
                      Math.max(1, Math.round(Number(e.target.value) || 1)),
                    ),
                  },
                })
              }
            />
          </label>
        )}
        <label className="ay-check">
          <input
            type="checkbox"
            checked={node.onError === 'continue'}
            disabled={disabled}
            onChange={(e) =>
              patch({ onError: e.target.checked ? 'continue' : undefined })
            }
          />
          {t('wfContinueOnError')}
        </label>
      </fieldset>
    </div>
  );
}
