import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Sparkles, Upload, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi, SkillFileRef } from '../chat/api';
import type { SkillDTO, SkillScope } from '../chat/types';
import { skillsKey } from '../skills/cache';
import { parseSkillMd } from '../skills/skillMd';
import { agentsKey, teamsKey } from '../team/teamCache';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Modal } from '../ui/Modal';
import { Skeleton } from '../ui/Skeleton';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import {
  draftSig,
  EditPanel,
  ErrorBar,
  ListRow,
  ListSkeleton,
  NameCell,
  OwnerStrip,
  SectionHeader,
  SetTable,
} from './settings/parts';
import { Wizard, type WizardStep } from './Wizard';

const MAX_FILE = 10 * 1024 * 1024;
const SCOPES: SkillScope[] = ['workspace', 'teams', 'agents'];

type Draft = {
  name: string;
  whenToUse: string;
  instructionsMarkdown: string;
  scope: SkillScope;
  teamIds: string[];
  agentIds: string[];
};
const EMPTY: Draft = {
  name: '',
  whenToUse: '',
  instructionsMarkdown: '',
  scope: 'workspace',
  teamIds: [],
  agentIds: [],
};

async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const toggled = (list: string[], id: string) =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

function useRefresh(orgId: string) {
  const qc = useQueryClient();
  return () => {
    for (const key of [
      'skills',
      'agentSkills',
      'teamSkills',
      'skillContent',
      'skillFiles',
    ])
      void qc.invalidateQueries({ queryKey: [key, orgId] });
  };
}

/** Destino já escolhido ao abrir o modal pelo painel de um agente ou time. */
export type SkillPreset = {
  scope: 'agents' | 'teams';
  id: string;
  name: string;
};

const presetDraft = (p?: SkillPreset): Draft =>
  p
    ? {
        ...EMPTY,
        scope: p.scope,
        teamIds: p.scope === 'teams' ? [p.id] : [],
        agentIds: p.scope === 'agents' ? [p.id] : [],
      }
    : EMPTY;

/** Campos comuns do cadastro: nome, quando usar, instruções, escopo único e destinos. */
function SkillFields({
  api,
  orgId,
  draft,
  onChange,
  errors,
}: {
  api: ChatApi;
  orgId: string;
  draft: Draft;
  onChange: (next: Draft) => void;
  errors: { name?: boolean; when?: boolean; targets?: boolean };
}) {
  const { t } = useTranslation();
  const teams = useQuery({
    queryKey: teamsKey(orgId),
    queryFn: () => api.teams(orgId),
  });
  const agents = useQuery({
    queryKey: agentsKey(orgId),
    queryFn: () => api.agents(orgId),
  });
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  return (
    <div className="ay-stack-form">
      <label className="ay-label">
        {t('skillName')}
        <input
          className="ay-field"
          value={draft.name}
          aria-invalid={errors.name || undefined}
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>
      <small className="ay-hint-inline">{t('skillNameHint')}</small>
      {errors.name && (
        <small className="ay-error" role="alert">
          {t('skillErrName')}
        </small>
      )}
      <label className="ay-label">
        {t('skillWhen')}
        <textarea
          className="ay-field"
          rows={2}
          value={draft.whenToUse}
          aria-invalid={errors.when || undefined}
          onChange={(e) => set({ whenToUse: e.target.value })}
        />
      </label>
      <small className="ay-hint-inline">{t('skillWhenHint')}</small>
      {errors.when && (
        <small className="ay-error" role="alert">
          {t('skillErrWhen')}
        </small>
      )}
      <label className="ay-label">
        {t('skillInstructions')}
        <textarea
          className="ay-field ay-skill-ta"
          rows={6}
          value={draft.instructionsMarkdown}
          onChange={(e) => set({ instructionsMarkdown: e.target.value })}
        />
      </label>
      <small className="ay-hint-inline">{t('skillInstructionsHint')}</small>
      <div className="ay-label">
        <span id="skill-scope-label">{t('skillScopeLabel')}</span>
        <div
          className="ay-scope"
          role="radiogroup"
          aria-labelledby="skill-scope-label"
        >
          {SCOPES.map((s) => (
            <label key={s}>
              <input
                type="radio"
                name="skill-scope"
                checked={draft.scope === s}
                onChange={() =>
                  set({
                    scope: s,
                    teamIds: s === 'teams' ? draft.teamIds : [],
                    agentIds: s === 'agents' ? draft.agentIds : [],
                  })
                }
              />
              {t(
                s === 'workspace'
                  ? 'skillScopeWorkspace'
                  : s === 'teams'
                    ? 'skillScopeTeams'
                    : 'skillScopeAgents',
              )}
            </label>
          ))}
        </div>
      </div>
      {draft.scope === 'teams' && (
        <fieldset className="ay-targets">
          <legend className="ay-k">{t('skillTargetsTeams')}</legend>
          {(teams.data ?? []).map((tm) => (
            <label key={tm.id}>
              <input
                type="checkbox"
                aria-label={tm.name}
                checked={draft.teamIds.includes(tm.id)}
                onChange={() => set({ teamIds: toggled(draft.teamIds, tm.id) })}
              />
              {tm.name}
            </label>
          ))}
        </fieldset>
      )}
      {draft.scope === 'agents' && (
        <fieldset className="ay-targets">
          <legend className="ay-k">{t('skillTargetsAgents')}</legend>
          {(agents.data ?? []).map((a) => (
            <label key={a.id}>
              <input
                type="checkbox"
                aria-label={`@${a.handle}`}
                checked={draft.agentIds.includes(a.id)}
                onChange={() =>
                  set({ agentIds: toggled(draft.agentIds, a.id) })
                }
              />
              @{a.handle} · {a.name}
            </label>
          ))}
        </fieldset>
      )}
      {errors.targets && (
        <small className="ay-error" role="alert">
          {t('skillErrTargets')}
        </small>
      )}
    </div>
  );
}

const validate = (d: Draft) => ({
  name: !d.name.trim(),
  when: !d.whenToUse.trim(),
  targets:
    (d.scope === 'teams' && d.teamIds.length === 0) ||
    (d.scope === 'agents' && d.agentIds.length === 0),
});
const hasErrors = (e: ReturnType<typeof validate>) =>
  e.name || e.when || e.targets;

/** Modal "Nova skill": campos, anexos (≤ 10 MB cada) e "Importar SKILL.md". */
export function NewSkillModal({
  api,
  orgId,
  onClose,
  preset,
}: {
  api: ChatApi;
  orgId: string;
  onClose: () => void;
  preset?: SkillPreset;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(orgId);
  const [draft, setDraft] = useState<Draft>(() => presetDraft(preset));
  const [files, setFiles] = useState<File[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [importErr, setImportErr] = useState(false);
  const wizStepRef = useRef<HTMLElement>(null);
  const wizScrollRef = useRef<HTMLDivElement>(null);
  const [errors, setErrors] = useState<ReturnType<typeof validate>>({
    name: false,
    when: false,
    targets: false,
  });
  const [busy, setBusy] = useState(false);

  const onImport = async (file: File | undefined) => {
    if (!file) return;
    const parsed = parseSkillMd(await file.text());
    setImportErr(!parsed);
    if (parsed) setDraft({ ...draft, ...parsed });
  };
  const onAttach = (list: FileList | File[] | null) => {
    const picked = Array.from(list ?? []);
    const big = picked.filter((f) => f.size > MAX_FILE);
    setNotes(big.map((f) => t('skillFileTooBig', { name: f.name })));
    setFiles((prev) => {
      const ok = picked.filter((f) => f.size <= MAX_FILE);
      // mesmo nome = substitui (nomes são únicos dentro da skill)
      return [...prev.filter((p) => !ok.some((f) => f.name === p.name)), ...ok];
    });
  };
  const submit = async () => {
    const e = validate(draft);
    setErrors(e);
    if (hasErrors(e)) return;
    setBusy(true);
    try {
      const created = await api.createSkill(orgId, {
        name: draft.name.trim(),
        whenToUse: draft.whenToUse.trim(),
        instructionsMarkdown: draft.instructionsMarkdown,
        scope: draft.scope,
        teamIds: draft.teamIds,
        agentIds: draft.agentIds,
      });
      for (const f of files)
        try {
          await api.addSkillFile(orgId, created.id, f.name, await toBase64(f));
        } catch {
          toast.push({
            tone: 'bad',
            text: t('skillFileFailed', { name: f.name }),
          });
        }
      refresh();
      toast.push({
        tone: 'ok',
        text: t('skillCreated', { name: created.name }),
      });
      onClose();
    } catch {
      toast.push({ tone: 'bad', text: t('skillSaveFailed') });
      setBusy(false);
    }
  };
  const [wizStep, setWizStep] = useState(0);
  const wizLast = wizStep === 1;
  // a etapa de conteúdo só avança com nome, quando usar e alvos válidos
  const goNext = () => {
    const e = validate(draft);
    setErrors(e);
    if (!hasErrors(e)) setWizStep(1);
  };
  const wizSteps: WizardStep[] = [0, 1].map((i) => ({
    name: t(`skillWizName_${i}`),
    title: t(`skillWizTitle_${i}`),
    help: t(`skillWizHelp_${i}`),
  }));
  return (
    <Modal
      title={t('skillNewTitle')}
      onClose={onClose}
      size="wide"
      className="ay-modal-wizard"
    >
      <Wizard
        label={t('skillNewTitle')}
        steps={wizSteps}
        step={wizStep}
        countText={`${t('routineWizStepOf', { n: wizStep + 1, total: 2 })} · ${wizSteps[wizStep]?.name ?? ''}`}
        progressLabel={t('skillNewTitle')}
        gotoLabel={(n) => t('routineWizGoto', { name: n })}
        onGoto={setWizStep}
        onSubmit={(e) => {
          e.preventDefault();
          if (wizLast) void submit();
          else goNext();
        }}
        stepRef={wizStepRef}
        scrollRef={wizScrollRef}
        busy={busy}
        last={wizLast}
        labels={{
          cancel: t('cancel'),
          back: t('agentBack'),
          next: t('agentNext'),
          submit: t('skillCreate'),
        }}
        onCancel={onClose}
        onBack={() => setWizStep(0)}
        onNext={goNext}
      >
        {wizStep === 0 && (
          <div className="ay-stp">
            {preset && (
              <p className="ay-panel-hint">
                {t('skillPreNote', { name: preset.name })}
              </p>
            )}
            <SkillFields
              api={api}
              orgId={orgId}
              draft={draft}
              onChange={setDraft}
              errors={errors}
            />
            <div className="ay-form-actions">
              <label className="ay-btn ghost sm">
                {t('skillImportFile')}
                <input
                  type="file"
                  hidden
                  accept=".md,text/markdown"
                  aria-label={t('skillImportFile')}
                  onChange={(e) => void onImport(e.target.files?.[0])}
                />
              </label>
            </div>
            {importErr && (
              <p className="ay-error" role="alert">
                {t('skillImportInvalid')}
              </p>
            )}
          </div>
        )}
        {wizStep === 1 && (
          <div className="ay-stp">
            <div className="ay-k">{t('skillAttachments')}</div>
            {files.map((f) => (
              <div className="ay-fileline" key={f.name}>
                <span>{f.name}</span>
                <button
                  type="button"
                  className="ay-icon-btn sm"
                  aria-label={t('skillFileRemove', { name: f.name })}
                  onClick={() => setFiles(files.filter((x) => x !== f))}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            ))}
            <div className="ay-form-actions">
              <label className="ay-btn ghost sm">
                <Upload size={14} aria-hidden="true" /> {t('skillAttachFile')}
                <input
                  type="file"
                  hidden
                  multiple
                  aria-label={t('skillAttachFile')}
                  onChange={(e) => {
                    onAttach(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
            <p className="ay-panel-hint">{t('skillAttachHint')}</p>
          </div>
        )}
        {notes.map((n) => (
          <p className="ay-error" role="alert" key={n}>
            {n}
          </p>
        ))}
      </Wizard>
    </Modal>
  );
}

/** Painel de edição da skill (editar = painel): campos, anexos existentes e zona de perigo. */
function SkillEditor({
  api,
  orgId,
  skill,
  readOnly,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  skill: SkillDTO;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(orgId);
  const content = useQuery({
    queryKey: ['skillContent', orgId, skill.id],
    queryFn: () => api.skillContent(orgId, skill.id),
  });
  const filesQ = useQuery({
    queryKey: ['skillFiles', orgId, skill.id],
    queryFn: () => api.skillFiles(orgId, skill.id),
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<ReturnType<typeof validate>>({
    name: false,
    when: false,
    targets: false,
  });
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const idle = () => {};
  if (content.isError || content.data === undefined)
    return (
      <EditPanel
        title={skill.name}
        dirty={false}
        readOnly
        onSave={idle}
        onDiscard={idle}
        onClose={onClose}
      >
        {content.isError ? (
          <ErrorBar
            text={t('skillLoadFailed')}
            onRetry={() => void content.refetch()}
          />
        ) : (
          <Skeleton height={200} radius={10} />
        )}
      </EditPanel>
    );
  const initial: Draft = {
    name: skill.name,
    whenToUse: skill.whenToUse,
    instructionsMarkdown: content.data,
    scope: skill.scope,
    teamIds: skill.teamIds,
    agentIds: skill.agentIds,
  };
  const d: Draft = draft ?? initial;
  const dirty = draft !== null && draftSig(draft) !== draftSig(initial);
  const save = async () => {
    const e = validate(d);
    setErrors(e);
    if (hasErrors(e)) return;
    setBusy(true);
    try {
      await api.updateSkill(orgId, skill.id, {
        name: d.name.trim(),
        whenToUse: d.whenToUse.trim(),
        instructionsMarkdown: d.instructionsMarkdown,
      });
      const same =
        d.scope === skill.scope &&
        d.teamIds.join() === skill.teamIds.join() &&
        d.agentIds.join() === skill.agentIds.join();
      if (!same)
        await api.setSkillTargets(orgId, skill.id, {
          scope: d.scope,
          teamIds: d.teamIds,
          agentIds: d.agentIds,
        });
      setDraft(null);
      refresh();
      toast.push({ tone: 'ok', text: t('skillSaved') });
    } catch {
      toast.push({ tone: 'bad', text: t('skillSaveFailed') });
    } finally {
      setBusy(false);
    }
  };
  const attach = async (list: FileList | null) => {
    const picked = Array.from(list ?? []);
    setNotes(
      picked
        .filter((f) => f.size > MAX_FILE)
        .map((f) => t('skillFileTooBig', { name: f.name })),
    );
    for (const f of picked.filter((x) => x.size <= MAX_FILE))
      try {
        await api.addSkillFile(orgId, skill.id, f.name, await toBase64(f));
      } catch {
        toast.push({
          tone: 'bad',
          text: t('skillFileFailed', { name: f.name }),
        });
      }
    refresh();
  };
  return (
    <EditPanel
      title={skill.name}
      dirty={dirty}
      readOnly={readOnly}
      busy={busy}
      onSave={() => void save()}
      onDiscard={() => {
        setDraft(null);
        setErrors({ name: false, when: false, targets: false });
      }}
      onClose={onClose}
      danger={
        <div className="ay-danger-zone">
          <b>{t('skillDangerTitle')}</b>
          <p>{t('skillDangerBody')}</p>
          <Button variant="danger" onClick={() => setConfirm(true)}>
            {t('skillDelete', { name: skill.name })}
          </Button>
        </div>
      }
    >
      <SkillFields
        api={api}
        orgId={orgId}
        draft={d}
        onChange={setDraft}
        errors={errors}
      />
      <div className="ay-k">{t('skillAttachments')}</div>
      {(filesQ.data ?? []).map((f: SkillFileRef) => (
        <div className="ay-fileline" key={f.id}>
          <span>{f.name}</span>
          {!readOnly && (
            <button
              type="button"
              className="ay-icon-btn sm"
              aria-label={t('skillFileRemove', { name: f.name })}
              onClick={() =>
                void api
                  .deleteSkillFile(orgId, skill.id, f.id)
                  .then(refresh)
                  .catch(() =>
                    toast.push({ tone: 'bad', text: t('skillSaveFailed') }),
                  )
              }
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      ))}
      {notes.map((n) => (
        <p className="ay-error" role="alert" key={n}>
          {n}
        </p>
      ))}
      {!readOnly && (
        <label className="ay-btn ghost sm">
          <Upload size={14} aria-hidden="true" /> {t('skillAttachFile')}
          <input
            type="file"
            hidden
            multiple
            aria-label={t('skillAttachFile')}
            onChange={(e) => {
              void attach(e.target.files);
              e.target.value = '';
            }}
          />
        </label>
      )}
      <p className="ay-panel-hint">{t('skillAttachHint')}</p>
      {confirm && (
        <Dialog
          title={t('skillDeleteTitle', { name: skill.name })}
          message={t('skillDeleteBody')}
          confirmLabel={t('skillDeleteConfirm')}
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={async () => {
            try {
              await api.deleteSkill(orgId, skill.id);
              refresh();
              toast.push({ tone: 'ok', text: t('skillDeleted') });
              setConfirm(false);
              onClose();
            } catch {
              setConfirm(false);
              toast.push({ tone: 'bad', text: t('skillSaveFailed') });
            }
          }}
        />
      )}
    </EditPanel>
  );
}

/** Vazio das skills (Configurações e abas do agente/time): o que é uma skill + a primeira ação, ou "peça ao dono". */
export function SkillsEmpty({
  isOwner,
  onCreate,
}: {
  isOwner: boolean;
  onCreate: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="ay-skills-empty" data-testid="skills-empty">
      <div className="ay-skills-empty-ill" aria-hidden="true">
        <Sparkles size={30} aria-hidden="true" />
      </div>
      <h4>{t('skillsEmptyTitle')}</h4>
      <p>{t('skillsEmptyBody')}</p>
      {isOwner ? (
        <Button variant="primary" onClick={onCreate}>
          <Plus size={14} aria-hidden="true" /> {t('skillsCreateFirst')}
        </Button>
      ) : (
        <p className="ay-panel-hint">{t('skillsEmptyAskOwner')}</p>
      )}
    </div>
  );
}

/** Configurações → Skills: tabela com escopo, "Nova skill" em modal e edição em painel sobreposto. */
export function SkillsSection({
  api,
  orgId,
  isOwner = true,
}: {
  api: ChatApi;
  orgId: string;
  isOwner?: boolean;
}) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const skills = useQuery({
    queryKey: skillsKey(orgId),
    queryFn: () => api.skills(orgId),
    enabled: !!orgId,
  });
  const current = skills.data?.find((s) => s.id === picked);
  const scopeLabel = (s: SkillDTO) =>
    t(
      s.scope === 'workspace'
        ? 'skillScopeWorkspace'
        : s.scope === 'teams'
          ? 'skillScopeTeams'
          : 'skillScopeAgents',
    );
  const who = (s: SkillDTO) =>
    s.scope === 'workspace'
      ? t('skillWho_workspace')
      : t(`skillWho_${s.scope}`, {
          count: s.scope === 'teams' ? s.teamIds.length : s.agentIds.length,
        });
  const showAction = isOwner && !skills.isError && !!skills.data?.length;
  return (
    <section aria-labelledby="set-skills">
      <SectionHeader
        id="set-skills"
        title={t('settingsSkills')}
        description={t('settingsSkillsIntro')}
        action={
          showAction && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus size={14} aria-hidden="true" /> {t('skillNew')}
            </Button>
          )
        }
      />
      {!isOwner && <OwnerStrip text={t('settingsSkillsOwnerOnly')} />}
      {skills.isError ? (
        <ErrorBar
          text={t('skillsLoadFailed')}
          onRetry={() => void skills.refetch()}
        />
      ) : !skills.data ? (
        <ListSkeleton />
      ) : skills.data.length === 0 ? (
        <SkillsEmpty isOwner={isOwner} onCreate={() => setCreating(true)} />
      ) : (
        <>
          <SetTable
            label={t('settingsSkills')}
            cols="minmax(0,2.4fr) minmax(0,1.2fr) minmax(0,1.1fr) 120px 14px"
            head={[
              t('skillColName'),
              t('skillColScope'),
              t('skillColFiles'),
              t('skillColReach'),
            ]}
          >
            {skills.data.map((s) => (
              <ListRow
                key={s.id}
                testId="skill-row"
                picked={s.id === picked}
                onOpen={() => setPicked(s.id)}
              >
                <NameCell
                  icon={<Sparkles size={16} aria-hidden="true" />}
                  title={<code>{s.name}</code>}
                  sub={s.whenToUse}
                />
                <div className="cc2">
                  <Tag tone={s.scope === 'workspace' ? 'info' : 'accent'}>
                    {scopeLabel(s)}
                  </Tag>
                </div>
                <div className="cc3">
                  {s.fileNames.length
                    ? t('skillFilesCount', { count: s.fileNames.length })
                    : t('skillNoFiles')}
                </div>
                <div className="cc4">{who(s)}</div>
              </ListRow>
            ))}
          </SetTable>
          <p className="ay-set-note">{t('skillsPromptNote')}</p>
        </>
      )}
      {creating && (
        <NewSkillModal
          api={api}
          orgId={orgId}
          onClose={() => setCreating(false)}
        />
      )}
      {current && (
        <SkillEditor
          key={current.id}
          api={api}
          orgId={orgId}
          skill={current}
          readOnly={!isOwner}
          onClose={() => setPicked(null)}
        />
      )}
    </section>
  );
}
