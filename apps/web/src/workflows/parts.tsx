/** Peças comuns do editor em lista (GUI-51) e do canvas (GUI-60). */
import type { WorkflowNode } from '@agents-yard/protocol';
import {
  Bot,
  GitBranch,
  GitMerge,
  Hourglass,
  Repeat,
  Send,
  ShieldCheck,
  Sparkles,
  Workflow as WorkflowIcon,
  Wrench,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AgentDTO } from '../chat/types';
import type { TagTone } from '../ui/Tag';
import { optionId } from './graph';
import type { WorkflowRunDTO, WorkflowStepStatus } from './types';

export const STEP_ICON = {
  agent: Bot,
  wait: Hourglass,
  condition: GitBranch,
  forEach: Repeat,
  subworkflow: WorkflowIcon,
  join: GitMerge,
  decide: Sparkles,
  tool: Wrench,
  approval: ShieldCheck,
  message: Send,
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
  decide: 'wfStepDecide',
  tool: 'wfStepTool',
  approval: 'wfStepApproval',
  message: 'wfStepMessage',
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
      {(node.type === 'agent' ||
        node.type === 'decide' ||
        node.type === 'tool') && (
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
      )}
      {node.type === 'agent' && (
        <>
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
      {node.type === 'decide' && (
        <>
          <label className="ay-label">
            {t('wfQuestion')}
            <input
              className="ay-field"
              value={node.question}
              disabled={disabled}
              onChange={(e) => patch({ question: e.target.value })}
            />
          </label>
          <OptionsField
            options={node.options}
            disabled={disabled}
            onChange={(options) => patch({ options })}
          />
          <OptionalExpression
            label={t('wfDecideInput')}
            value={node.input}
            disabled={disabled}
            onChange={(input) => patch({ input })}
          />
        </>
      )}
      {node.type === 'tool' && (
        <>
          <label className="ay-label">
            {t('wfToolName')}
            <input
              className="ay-field"
              value={node.tool}
              disabled={disabled}
              onChange={(e) => patch({ tool: e.target.value })}
            />
          </label>
          <label className="ay-label">
            {t('wfToolInstructions')}
            <textarea
              className="ay-field"
              rows={2}
              value={node.instructions ?? ''}
              disabled={disabled}
              onChange={(e) =>
                patch({
                  instructions: e.target.value.trim()
                    ? e.target.value
                    : undefined,
                })
              }
            />
          </label>
          <OptionalExpression
            label={t('wfToolInput')}
            value={node.input}
            disabled={disabled}
            onChange={(input) => patch({ input })}
          />
        </>
      )}
      {node.type === 'approval' && (
        <>
          <label className="ay-label">
            {t('wfApprovalTitle')}
            <input
              className="ay-field"
              value={node.title}
              disabled={disabled}
              onChange={(e) => patch({ title: e.target.value })}
            />
          </label>
          <label className="ay-label">
            {t('wfApprovalDetail')}
            <textarea
              className="ay-field"
              rows={2}
              value={node.detail ?? ''}
              placeholder="{{ input.nome }}"
              disabled={disabled}
              onChange={(e) =>
                patch({
                  detail: e.target.value.trim() ? e.target.value : undefined,
                })
              }
            />
          </label>
          <label className="ay-label">
            {t('wfApprovalHours')}
            <input
              className="ay-field"
              type="number"
              min={1}
              max={168}
              value={Math.round((node.timeoutSeconds ?? 86400) / 3600)}
              disabled={disabled}
              onChange={(e) => {
                const hours = Math.min(
                  168,
                  Math.max(1, Math.round(Number(e.target.value) || 24)),
                );
                patch({
                  timeoutSeconds: hours === 24 ? undefined : hours * 3600,
                });
              }}
            />
          </label>
        </>
      )}
      {node.type === 'message' && (
        <>
          <label className="ay-label">
            {t('wfMessageChannel')}
            <select
              className="ay-field"
              value={node.channel}
              disabled={disabled}
              onChange={(e) => patch({ channel: e.target.value })}
            >
              <option value="app">{t('wfMessageChannelApp')}</option>
              <option value="whatsapp">{t('wfMessageChannelWhatsapp')}</option>
            </select>
          </label>
          {node.channel === 'whatsapp' && (
            <p className="muted">{t('wfMessageWhatsappNote')}</p>
          )}
          <label className="ay-label">
            {t('wfMessageTo')}
            <input
              className="ay-field"
              value={node.to}
              disabled={disabled}
              onChange={(e) => patch({ to: e.target.value })}
            />
          </label>
          <label className="ay-label">
            {t('wfMessageText')}
            <textarea
              className="ay-field"
              rows={3}
              value={node.text}
              placeholder="{{ input.nome }}"
              disabled={disabled}
              onChange={(e) => patch({ text: e.target.value })}
            />
          </label>
        </>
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

function OptionalExpression({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string | undefined;
  disabled: boolean;
  onChange: (value: string | undefined) => void;
}) {
  return (
    <label className="ay-label">
      {label}
      <input
        className="ay-field"
        value={value ?? ''}
        placeholder="input"
        disabled={disabled}
        onChange={(e) =>
          onChange(e.target.value.trim() ? e.target.value : undefined)
        }
      />
    </label>
  );
}

/** Saídas do Decidir com IA: uma por linha; o id vem do rótulo (o motor segue pelo id). */
function OptionsField({
  options,
  disabled,
  onChange,
}: {
  options: { id: string; label: string }[];
  disabled: boolean;
  onChange: (options: { id: string; label: string }[]) => void;
}) {
  const { t } = useTranslation();
  return (
    <label className="ay-label">
      {t('wfOptions')}
      <textarea
        className="ay-field"
        rows={3}
        value={options.map((o) => o.label).join('\n')}
        disabled={disabled}
        onChange={(e) => {
          const taken = new Set<string>();
          onChange(
            e.target.value
              .split('\n')
              .slice(0, 6)
              .map((label) => {
                const kept = options.find((o) => o.label === label.trim());
                if (kept && !taken.has(kept.id)) {
                  taken.add(kept.id);
                  return { id: kept.id, label: label.trim() };
                }
                return { id: optionId(label, taken), label: label.trim() };
              })
              .filter((o, i, all) => o.label || i === all.length - 1),
          );
        }}
      />
    </label>
  );
}
