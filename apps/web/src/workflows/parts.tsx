/** Peças comuns do editor em lista (GUI-51) e do canvas (GUI-60). */
import type { WorkflowNode } from '@agents-yard/protocol';
import { Bot, GitBranch, Hourglass } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AgentDTO } from '../chat/types';
import type { TagTone } from '../ui/Tag';
import type { WorkflowRunDTO, WorkflowStepStatus } from './types';

export const STEP_ICON = { agent: Bot, wait: Hourglass, condition: GitBranch };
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
} as const;

export function json(value: unknown) {
  return JSON.stringify(value ?? null, null, 2);
}

/** Campos de configuração de um nó (Agente, Esperar, Condição). */
export function NodeFields({
  node,
  patch,
  agents,
  disabled,
}: {
  node: WorkflowNode;
  patch: (p: Record<string, unknown>) => void;
  agents: AgentDTO[];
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
    </div>
  );
}
