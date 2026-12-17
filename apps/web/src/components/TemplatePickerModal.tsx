import {
  CalendarCheck,
  GitPullRequest,
  Headset,
  type LucideIcon,
  Megaphone,
  PencilLine,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TOOL_NAMES, type ToolName } from '../chat/types';
import {
  AGENT_TEMPLATES,
  type AgentTemplate,
  type TemplateDraft,
  type TemplateId,
  templateDraft,
  templateLang,
} from '../onboarding/templates';
import {
  AGENT_ERROR_KEY,
  type AgentServerError,
  saveErrorOf,
} from '../team/agentErrors';
import { suggestHandle, validateAgentForm } from '../team/validate';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const ITEM_MAX = 500;
const ICONS: Record<TemplateId, LucideIcon> = {
  dev: GitPullRequest,
  content: Megaphone,
  support: Headset,
  personal: CalendarCheck,
};
const tooLong = (s: string) => Array.from(s.trim()).length > ITEM_MAX;

/**
 * GUI-27: "Novo agente a partir de um template". Duas telas (escolher → revisar e criar): com o passo de
 * abrir o seletor, criar leva no máximo 3 passos. O conteúdo segue a língua da interface no momento da
 * escolha; tudo é editável. "Começar do zero" troca para o assistente completo (`onBlank`).
 */
export function TemplatePickerModal({
  takenHandles,
  onSubmit,
  onBlank,
  onClose,
}: {
  takenHandles: readonly string[];
  /** Cria o agente; rejeita só se o próprio agente não foi criado. */
  onSubmit: (draft: TemplateDraft) => Promise<void>;
  onBlank: () => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [draft, setDraft] = useState<TemplateDraft | null>(null);
  const [handleEdited, setHandleEdited] = useState(false);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<AgentServerError | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  const screen = draft ? 'review' : 'choose';

  // troca de tela: o foco vai para o título da tela nova (o modal cuida do foco inicial)
  // biome-ignore lint/correctness/useExhaustiveDependencies: roda só quando a tela muda
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus();
  }, [screen]);

  const choose = (tpl: AgentTemplate) => {
    setDraft(templateDraft(tpl, templateLang(i18n.language), takenHandles));
    setHandleEdited(false);
    setShown(false);
    setServerError(null);
  };
  const patch = (p: Partial<TemplateDraft>) =>
    setDraft((d) => (d ? { ...d, ...p } : d));

  const stepName = t(draft ? 'tplStepReview' : 'tplStepChoose');
  const progress = (
    <p className="ay-tpl-step">
      {t('tplStepOf', { n: draft ? 2 : 1, name: stepName })}
    </p>
  );

  if (!draft)
    return (
      <Modal
        title={t('tplModalTitle')}
        onClose={onClose}
        size="wide"
        className="ay-tpl-modal"
      >
        {progress}
        <h4 className="ay-tpl-title" ref={heading} tabIndex={-1}>
          {t('tplChooseTitle')}
        </h4>
        <p className="ay-tpl-help">{t('tplChooseHelp')}</p>
        <ul className="ay-tpl-grid" aria-label={t('tplListLabel')}>
          {AGENT_TEMPLATES.map((tpl) => {
            const c = tpl.content[templateLang(i18n.language)];
            const Icon = ICONS[tpl.id];
            return (
              <li key={tpl.id}>
                <button
                  type="button"
                  className="ay-tpl-card"
                  data-template={tpl.id}
                  onClick={() => choose(tpl)}
                >
                  <span className="ay-tpl-name">
                    <Icon aria-hidden="true" size={18} />
                    {c.name}
                  </span>
                  <span className="ay-tpl-desc">{c.description}</span>
                  <span className="ay-tpl-count">
                    {t('tplCounts', {
                      tools: tpl.tools.length,
                      rules: c.rules.length,
                      goals: c.goals.length,
                    })}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="ay-tpl-blank">
          <Button onClick={onBlank}>
            <PencilLine aria-hidden="true" size={16} /> {t('tplBlank')}
          </Button>
          <span>{t('tplBlankHelp')}</span>
        </div>
      </Modal>
    );

  const errors = validateAgentForm({ ...draft, model: '', effort: '' });
  const ruleErr = draft.rules.map(tooLong);
  const goalErr = draft.goals.map(tooLong);
  const invalid =
    Object.keys(errors).length > 0 ||
    ruleErr.some(Boolean) ||
    goalErr.some(Boolean);
  const err = (k: keyof typeof errors) =>
    shown && errors[k] ? (
      <small className="ay-error" role="alert">
        {t(errors[k] as string)}
      </small>
    ) : null;

  const create = async () => {
    setShown(true);
    if (invalid) return;
    setBusy(true);
    setServerError(null);
    try {
      await onSubmit({
        ...draft,
        name: draft.name.trim(),
        rules: draft.rules.map((r) => r.trim()).filter(Boolean),
        goals: draft.goals.map((g) => g.trim()).filter(Boolean),
      });
      onClose();
    } catch (e) {
      setServerError(saveErrorOf(e));
      setBusy(false);
    }
  };

  const toggleTool = (n: ToolName, on: boolean) =>
    patch({
      tools: TOOL_NAMES.filter((x) => (x === n ? on : draft.tools.includes(x))),
    });

  const itemList = (
    kind: 'rule' | 'goal',
    items: string[],
    bad: boolean[],
    set: (next: string[]) => void,
  ) => {
    const cap = kind === 'rule' ? 'Rule' : 'Goal';
    return (
      <>
        <ol className="ay-tpl-items">
          {items.map((text, i) => {
            const n = i + 1;
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: linhas editáveis sem id; a posição é a identidade
              <li key={i}>
                <label className="ay-label">
                  {t(`tpl${cap}Label`, { n })}
                  <input
                    className="ay-field"
                    value={text}
                    aria-invalid={(shown && bad[i]) || undefined}
                    onChange={(e) =>
                      set(items.map((x, j) => (j === i ? e.target.value : x)))
                    }
                  />
                  {shown && bad[i] && (
                    <small className="ay-error" role="alert">
                      {t('tplItemTooLong')}
                    </small>
                  )}
                </label>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t(`tpl${cap}Remove`, { n })}
                  onClick={() => set(items.filter((_, j) => j !== i))}
                >
                  ✕
                </Button>
              </li>
            );
          })}
        </ol>
        <Button variant="ghost" size="sm" onClick={() => set([...items, ''])}>
          <span aria-hidden="true">＋</span> {t(`tpl${cap}Add`)}
        </Button>
      </>
    );
  };

  return (
    <Modal
      title={t('tplModalTitle')}
      onClose={onClose}
      size="wide"
      className="ay-tpl-modal"
    >
      <form
        className="ay-tpl-review"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        {progress}
        <h4 className="ay-tpl-title" ref={heading} tabIndex={-1}>
          {t('tplReviewTitle', { name: draft.name.trim() || '…' })}
        </h4>
        <p className="ay-tpl-help">{t('tplReviewHelp')}</p>
        <p className="ay-tpl-note">{t('tplNoSecrets')}</p>
        <div className="ay-two">
          <label className="ay-label">
            {t('agentName')}
            <input
              className="ay-field"
              value={draft.name}
              onChange={(e) =>
                patch({
                  name: e.target.value,
                  ...(handleEdited
                    ? {}
                    : { handle: suggestHandle(e.target.value) }),
                })
              }
            />
            {err('name')}
          </label>
          <label className="ay-label">
            {t('agentHandle')}
            <input
              className="ay-field"
              value={draft.handle}
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => {
                setHandleEdited(true);
                setServerError(null);
                patch({ handle: e.target.value });
              }}
            />
            {err('handle')}
            {serverError === 'handle_taken' && (
              <small className="ay-error" role="alert">
                {t('errHandleTaken')}
              </small>
            )}
          </label>
        </div>
        <label className="ay-label">
          {t('agentDescription')}
          <input
            className="ay-field"
            value={draft.description}
            onChange={(e) => patch({ description: e.target.value })}
          />
          {err('description')}
        </label>
        <label className="ay-label">
          {t('agentInstructions')}
          <textarea
            className="ay-field"
            rows={6}
            value={draft.instructions}
            onChange={(e) => patch({ instructions: e.target.value })}
          />
        </label>
        <fieldset className="ay-tpl-set">
          <legend>{t('tplTools')}</legend>
          <p className="ay-tpl-help">{t('tplToolsHelp')}</p>
          <div className="ay-tpl-tools">
            {TOOL_NAMES.map((n) => (
              <label key={n} className="ay-tpl-tool">
                <input
                  type="checkbox"
                  checked={draft.tools.includes(n)}
                  onChange={(e) => toggleTool(n, e.target.checked)}
                />
                <span>
                  <code>{n}</code>
                  <small>{t(`tool_${n}`)}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="ay-tpl-set">
          <legend>{t('tplRules')}</legend>
          <p className="ay-tpl-help">{t('tplRulesHelp')}</p>
          {itemList('rule', draft.rules, ruleErr, (rules) => patch({ rules }))}
        </fieldset>
        <fieldset className="ay-tpl-set">
          <legend>{t('tplGoals')}</legend>
          <p className="ay-tpl-help">{t('tplGoalsHelp')}</p>
          {itemList('goal', draft.goals, goalErr, (goals) => patch({ goals }))}
        </fieldset>
        {serverError && serverError !== 'handle_taken' && (
          <p className="ay-error" role="alert">
            {t(AGENT_ERROR_KEY[serverError])}
          </p>
        )}
        <div className="ay-tpl-actions">
          <Button onClick={() => setDraft(null)} disabled={busy}>
            {t('tplBack')}
          </Button>
          <span className="grow" />
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={busy}>
            {t('tplCreate')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
