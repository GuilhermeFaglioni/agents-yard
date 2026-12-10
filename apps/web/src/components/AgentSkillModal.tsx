import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import type { SkillDTO } from '../chat/types';
import { apiErrorKey } from '../rules/errors';
import { parseSkillMd } from '../skills/skillMd';
import { skillDirectoryEntries } from '../skills/upload';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/Toast';

type Mode = 'upload' | 'editor';
type Problem = { title: string; detail?: string | undefined };

/**
 * "＋ Nova skill" da aba Skills do agente (passo 9 · R11, wireframe 10): subir pasta/.zip ou escrever o SKILL.md.
 * A skill nasce de escopo "agentes" já ligada a este agente; o servidor valida tudo (traversal, limites, front matter)
 * e a mensagem dele aparece aqui.
 */
export function AgentSkillModal({
  api,
  orgId,
  agentId,
  agentName,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  agentId: string;
  agentName: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const group = useId();
  const [mode, setMode] = useState<Mode>('upload');
  const [md, setMd] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const run = async (call: () => Promise<SkillDTO>, failKey: string) => {
    setBusy(true);
    setProblem(null);
    try {
      const skill = await call();
      toast.push({
        tone: 'ok',
        text: t('skillImported', { name: skill.name }),
      });
      for (const key of ['skills', 'agentSkills', 'teamSkills'])
        void qc.invalidateQueries({ queryKey: [key, orgId] });
      onClose();
    } catch (e) {
      setProblem({
        title: t(failKey),
        detail: t(apiErrorKey(e)),
      });
    } finally {
      setBusy(false);
    }
  };

  const createFromEditor = () => {
    const parsed = parseSkillMd(md);
    if (!parsed) {
      setProblem({ title: t('skillErrFrontmatter') });
      return;
    }
    void run(
      () =>
        api.createSkill(orgId, {
          name: parsed.name,
          whenToUse: parsed.whenToUse,
          instructionsMarkdown: parsed.instructionsMarkdown,
          scope: 'agents',
          teamIds: [],
          agentIds: [agentId],
        }),
      'skillCreateFailed',
    );
  };

  return (
    <Modal
      title={t('skillCreateAgentTitle', { name: agentName })}
      onClose={onClose}
      size="md"
    >
      <div className="ay-modal-form ay-form-dialog ay-skill-agent">
        <p className="ay-form-lead">{t('skillAgentLead')}</p>
        <div
          className="ay-followup-modes"
          role="radiogroup"
          aria-label={t('skillModeLabel')}
        >
          {(['upload', 'editor'] as const).map((m) => (
            <label key={m} className={`ay-radio${mode === m ? ' on' : ''}`}>
              <input
                type="radio"
                name={group}
                checked={mode === m}
                onChange={() => {
                  setMode(m);
                  setProblem(null);
                }}
              />
              {t(m === 'upload' ? 'skillModeUpload' : 'skillModeEditor')}
            </label>
          ))}
        </div>
        {mode === 'upload' ? (
          <div className="ay-skill-drop">
            <p className="ay-panel-hint">{t('skillUploadHint')}</p>
            <label className="ay-pick">
              {t('skillPickZip')}
              <input
                type="file"
                accept=".zip,application/zip"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file)
                    void run(
                      () => api.importSkillZip(orgId, file, [agentId]),
                      'skillImportFailed',
                    );
                }}
              />
            </label>
            <label className="ay-pick">
              {t('skillPickFolder')}
              <input
                type="file"
                multiple
                disabled={busy}
                // atributo não padrão: o navegador devolve `webkitRelativePath` em cada arquivo
                {...({ webkitdirectory: '' } as Record<string, string>)}
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  if (files.length)
                    void run(
                      () =>
                        api.importSkillDirectory(
                          orgId,
                          skillDirectoryEntries(files),
                          [agentId],
                        ),
                      'skillImportFailed',
                    );
                }}
              />
            </label>
            {busy && <p className="ay-panel-hint">{t('skillImporting')}</p>}
          </div>
        ) : (
          <label>
            {t('skillMdLabel')}
            <textarea
              className="ay-field ay-mono"
              rows={12}
              spellCheck={false}
              value={md}
              placeholder={t('skillMdPlaceholder')}
              onChange={(e) => setMd(e.target.value)}
            />
          </label>
        )}
        {problem && (
          <p className="ay-form-error" role="alert">
            {problem.title}
            {problem.detail && (
              <>
                {' '}
                — <span>{problem.detail}</span>
              </>
            )}
          </p>
        )}
        <div className="ay-form-footer">
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          {mode === 'editor' && (
            <Button variant="primary" loading={busy} onClick={createFromEditor}>
              {t('skillCreateAgent')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
