import { AgentAvatar } from '@agents-yard/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileText,
  FolderOpen,
  Plus,
  PowerOff,
  RotateCw,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, type ChatApi } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import type { FileRoot } from '../chat/types';
import { TeamAvatar } from '../components/Assignee';
import { PanelToggle, SidePanel, usePanel } from '../shell/AppShell';
import { agentsKey, teamsKey } from '../team/teamCache';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Skeleton } from '../ui/Skeleton';
import { useToast } from '../ui/Toast';
import { FileModals } from './FileModals';
import { DirRows, type TreeCtx } from './FileTree';
import { FileViewer } from './FileViewer';
import {
  baseName,
  decodeBase64,
  encodeBase64,
  isReadOnlyPath,
  joinPath,
  parentPath,
  parseRootParam,
  rootParam,
} from './model';
import { isOffline, useDir } from './useFilesData';

export type FilesSearch = {
  root?: string | undefined;
  file?: string | undefined;
};
type Tab = FileRoot['kind'];
type Modal = 'folder' | 'upload' | 'move' | null;
const WS: FileRoot = { kind: 'workspace' };

const ancestors = (path: string) => {
  const out: string[] = [];
  for (let p = parentPath(path); p; p = parentPath(p)) out.push(p);
  return out;
};

/** Tela Arquivos (wireframe 07): raiz + árvore + visualizador no painel direito; ações de membro e dono. */
export function FilesView({
  api,
  orgId,
  search,
  onSearch,
}: {
  api: ChatApi;
  orgId: string;
  search: FilesSearch;
  onSearch: (next: FilesSearch) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const panel = usePanel();

  const parsed = parseRootParam(search.root) ?? WS;
  const [tab, setTab] = useState<Tab>(parsed.kind);
  useEffect(() => {
    if (search.root) setTab(parsed.kind);
  }, [search.root, parsed.kind]);

  const agents = useQuery({
    queryKey: agentsKey(orgId),
    queryFn: () => api.agents(orgId),
    enabled: !!orgId,
  });
  const teams = useQuery({
    queryKey: teamsKey(orgId),
    queryFn: () => api.teams(orgId),
    enabled: !!orgId,
  });
  const scopes =
    tab === 'team'
      ? (teams.data ?? []).map((x) => ({ id: x.id, name: x.name }))
      : tab === 'agent'
        ? (agents.data ?? []).map((x) => ({ id: x.id, name: x.name }))
        : [];
  const scopeId =
    parsed.kind === tab && 'id' in parsed ? parsed.id : scopes[0]?.id;
  const root: FileRoot | null =
    tab === 'workspace' ? WS : scopeId ? { kind: tab, id: scopeId } : null;
  const rk = root ? rootParam(root) : '';
  const scopeName = scopes.find((s) => s.id === scopeId)?.name ?? '';
  const rootLabel =
    tab === 'workspace'
      ? 'workspace'
      : tab === 'team'
        ? `teams/${scopeId}`
        : `agents/${scopeId}`;

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [selDir, setSelDir] = useState<string | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [deleting, setDeleting] = useState<{
    path: string;
    isDir: boolean;
  } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [renamingFor, setRenamingFor] = useState<string | null>(null);
  // trocar de raiz zera expansão e seleção de pasta
  // biome-ignore lint/correctness/useExhaustiveDependencies: reage só à troca de raiz
  useEffect(() => {
    setExpanded(new Set());
    setSelDir(null);
  }, [rk]);

  const file = search.file;
  // link do chat / seleção externa: expande as pastas até o arquivo
  useEffect(() => {
    if (file)
      setExpanded((s) => {
        const next = new Set(s);
        for (const a of ancestors(file)) next.add(a);
        return next;
      });
  }, [file]);

  // O painel nasce fechado: só abre ao escolher um item (ou pelo ▥), como em Tarefas.
  const { setOpenTransient, restoreOpen } = panel;
  const initialFile = useRef(file);
  useEffect(() => {
    setOpenTransient(!!initialFile.current);
    return restoreOpen;
  }, [setOpenTransient, restoreOpen]);
  useEffect(() => {
    if (file) setOpenTransient(true);
  }, [file, setOpenTransient]);
  const wasOpen = useRef(panel.open);
  useEffect(() => {
    if (wasOpen.current && !panel.open && file)
      onSearch(rk ? { root: rk } : {});
    wasOpen.current = panel.open;
  }, [panel.open, file, onSearch, rk]);
  const { setWide } = panel;
  useEffect(() => () => setWide(false), [setWide]);

  const rootDir = useDir(api, orgId, root, '');
  const offline = isOffline(rootDir.error);
  const dirOf = (p: string) => (selDir && !isReadOnlyPath(selDir) ? selDir : p);
  const target = dirOf('');
  const where = `${rootLabel}/${target ? `${target}/` : ''}`;
  const fileEntry = useQuery({
    queryKey: ['files', orgId, rk, 'dir', file ? parentPath(file) : ''],
    queryFn: () =>
      api.listFiles(orgId, root as FileRoot, parentPath(file ?? '')),
    enabled: !!file && !!root,
    select: (entries) => entries.find((e) => e.name === baseName(file ?? '')),
  });

  const fail = (e: unknown) =>
    toast.push({
      tone: 'bad',
      text: isOffline(e)
        ? t('filesOfflineTitle')
        : e instanceof ApiError && e.code === 'already_exists'
          ? t('filesAlreadyExists')
          : t('filesActionFailed'),
    });
  /** Mutação: sucesso revalida tudo sob `files`; falha vira toast e não deixa estado otimista. */
  const run = async (
    fn: () => Promise<void>,
    okText?: string,
    silent = false,
  ) => {
    try {
      await fn();
      void qc.invalidateQueries({ queryKey: ['files', orgId] });
      if (okText) toast.push({ tone: 'ok', text: okText });
      return true;
    } catch (e) {
      if (!silent) fail(e);
      return false;
    }
  };

  const select = (path: string) => {
    onSearch({ root: rk, file: path });
    panel.setOpen(true);
  };
  const download = async (path: string) => {
    if (!root) return;
    try {
      const { contentBase64 } = await api.readFile(orgId, root, path);
      const url = URL.createObjectURL(
        new Blob([decodeBase64(contentBase64) as BlobPart]),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = baseName(path);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.push({ text: t('filesDownloading', { name: baseName(path) }) });
    } catch (e) {
      fail(e);
    }
  };
  const afterRemoved = (path: string, to?: string) => {
    if (file && (file === path || file.startsWith(`${path}/`)))
      onSearch(
        to ? { root: rk, file: to + file.slice(path.length) } : { root: rk },
      );
  };
  const rename = async (path: string, newName: string) => {
    if (!root) return false;
    const to = joinPath(parentPath(path), newName);
    const ok = await run(
      () => api.moveFile(orgId, root, path, to),
      t('filesRenamed', { name: newName }),
    );
    if (ok) afterRemoved(path, to);
    return ok;
  };

  const ctx: TreeCtx | null = root
    ? {
        api,
        orgId,
        root,
        expanded,
        selDir,
        selFile: file ?? null,
        toggleDir: (p) => {
          setSelDir(p);
          setExpanded((s) => {
            const n = new Set(s);
            if (!n.delete(p)) n.add(p);
            return n;
          });
        },
        openItem: select,
        onDownload: (p) => void download(p),
        onRename: (p) => {
          select(p);
          setRenamingFor(p);
        },
        onDelete: (p, isDir) => setDeleting({ path: p, isDir }),
      }
    : null;

  const noScopes = tab !== 'workspace' && !root;
  const info =
    tab === 'workspace'
      ? t('filesInfoWorkspace')
      : tab === 'agent'
        ? t('filesInfoAgent', { name: scopeName })
        : t('filesInfoTeam');
  const rootItems = useMemo(
    () => [
      { id: 'workspace', label: t('filesRootWorkspace') },
      { id: 'team', label: t('filesRootTeams') },
      { id: 'agent', label: t('filesRootAgents') },
    ],
    [t],
  );
  const disabled = offline || !root || rootDir.isLoading;

  return (
    <>
      <header className="ay-chead">
        <h2>
          <span className="hash" aria-hidden="true">
            <FolderOpen size={16} aria-hidden="true" />
          </span>{' '}
          {t('filesTitle')}
        </h2>
        <span className="meta ay-fs-crumb">
          {(file ? `${rootLabel}/${file}` : `${rootLabel}/`).replace(
            /\//g,
            ' / ',
          )}
        </span>
        <span className="grow" />
        <Button disabled={disabled} onClick={() => setModal('folder')}>
          <Plus size={14} aria-hidden="true" /> {t('filesNewFolder')}
        </Button>
        <Button
          variant="primary"
          disabled={disabled}
          onClick={() => setModal('upload')}
        >
          <Upload size={14} aria-hidden="true" /> {t('filesUpload')}
        </Button>
        <PanelToggle />
      </header>
      <div className="ay-toolbar ay-fs-toolbar">
        <SegmentedControl
          idPrefix="files-root"
          ariaLabel={t('filesRootLabel')}
          value={tab}
          onChange={(id) => {
            setTab(id as Tab);
            onSearch(id === 'workspace' ? { root: 'workspace' } : {});
          }}
          items={rootItems}
        />
        {scopes.length > 0 && (
          <div className="ay-fs-chips">
            {scopes.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`ay-fs-chip${s.id === scopeId ? ' on' : ''}`}
                aria-pressed={s.id === scopeId}
                onClick={() =>
                  onSearch({
                    root: rootParam({ kind: tab, id: s.id } as FileRoot),
                  })
                }
              >
                {tab === 'team' ? (
                  <TeamAvatar id={s.id} name={s.name} size={22} />
                ) : (
                  <AgentAvatar
                    config={avatarConfig(
                      agents.data?.find((a) => a.id === s.id)?.avatar ?? null,
                    )}
                    seed={s.id}
                    state="idle"
                    size={22}
                    label={s.name}
                  />
                )}
                {s.name}
              </button>
            ))}
          </div>
        )}
      </div>
      {!noScopes && <p className="ay-fs-strip ay-fs-info">{info}</p>}

      {noScopes ? (
        <div className="ay-scroll">
          <div className="ay-state">
            <div className="big" aria-hidden="true">
              <FolderOpen size={30} aria-hidden="true" />
            </div>
            <h3>{t('filesEmptyTitle')}</h3>
            <p>{t('filesNoScope')}</p>
          </div>
        </div>
      ) : offline ? (
        <div className="ay-scroll">
          <div className="ay-state">
            <div className="big" aria-hidden="true">
              <PowerOff size={30} aria-hidden="true" />
            </div>
            <h3>{t('filesOfflineTitle')}</h3>
            <p>{t('filesOfflineBody')}</p>
            <div className="act">
              <Button onClick={() => void rootDir.refetch()}>
                <RotateCw size={14} aria-hidden="true" /> {t('retry')}
              </Button>
            </div>
          </div>
        </div>
      ) : rootDir.isError ? (
        <div className="ay-scroll">
          <div className="ay-state err" role="alert">
            <div className="big" aria-hidden="true">
              <TriangleAlert size={30} aria-hidden="true" />
            </div>
            <h3>{t('filesErrorTitle')}</h3>
            <p>{t('filesErrorBody')}</p>
            <div className="act">
              <Button onClick={() => void rootDir.refetch()}>
                <RotateCw size={14} aria-hidden="true" /> {t('retry')}
              </Button>
            </div>
          </div>
        </div>
      ) : rootDir.isLoading ? (
        <div className="ay-scroll">
          <div className="ay-fs-tree ay-fs-loading">
            {[46, 62, 54, 38, 50, 44].map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
              <Skeleton key={i} width={`${w}%`} height={18} />
            ))}
          </div>
        </div>
      ) : !rootDir.data?.length ? (
        <div className="ay-scroll">
          <div className="ay-state">
            <div className="big" aria-hidden="true">
              <FolderOpen size={30} aria-hidden="true" />
            </div>
            <h3>{t('filesEmptyTitle')}</h3>
            <p>{t('filesEmptyBody')}</p>
            <div className="act">
              <Button onClick={() => setModal('upload')}>
                <Upload size={14} aria-hidden="true" /> {t('filesUpload')}
              </Button>
              <Button variant="ghost" onClick={() => setModal('folder')}>
                <Plus size={14} aria-hidden="true" /> {t('filesNewFolder')}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="ay-scroll">
          <div
            className="ay-fs-tree"
            role="tree"
            aria-label={t('filesTreeLabel')}
          >
            <div className="ay-fs-thead" aria-hidden="true">
              <span>{t('filesColName')}</span>
              <span>{t('filesColSize')}</span>
              <span>{t('filesColModified')}</span>
              <span />
            </div>
            {ctx && <DirRows ctx={ctx} path="" depth={0} />}
          </div>
        </div>
      )}

      <SidePanel
        tabs={[{ id: 'file', label: t('filesPanelTab') }]}
        tab="file"
        onTab={() => {}}
      >
        {file && root ? (
          <FileViewer
            key={file}
            api={api}
            orgId={orgId}
            root={root}
            path={file}
            entry={fileEntry.data}
            rootLabel={rootLabel}
            renaming={renamingFor === file}
            onRenaming={(on) => setRenamingFor(on ? file : null)}
            wide={panel.wide}
            onWide={() => panel.setWide(!panel.wide)}
            onDownload={() => void download(file)}
            onRename={(n) => rename(file, n)}
            onMove={() => setModal('move')}
            onDelete={() =>
              setDeleting({
                path: file,
                isDir: fileEntry.data?.kind === 'directory',
              })
            }
          />
        ) : (
          <div className="ay-state ay-fs-pick">
            <div className="big" aria-hidden="true">
              <FileText size={30} aria-hidden="true" />
            </div>
            <h3>{t('filesPickFile')}</h3>
            <p>{t('filesPickFileBody')}</p>
          </div>
        )}
      </SidePanel>

      {modal === 'folder' && root && (
        <FileModals.NewFolder
          where={where}
          onClose={() => setModal(null)}
          onCreate={async (name) => {
            const ok = await run(
              () => api.createDirectory(orgId, root, joinPath(target, name)),
              t('filesFolderCreated', { name }),
            );
            if (ok && target) setExpanded((s) => new Set(s).add(target));
            return ok;
          }}
        />
      )}
      {modal === 'upload' && root && (
        <FileModals.Upload
          where={where}
          onClose={() => setModal(null)}
          onUpload={async (valid, skipped) => {
            let done = 0;
            for (const f of valid) {
              const ok = await run(
                async () =>
                  api.writeFile(
                    orgId,
                    root,
                    joinPath(target, f.name),
                    encodeBase64(new Uint8Array(await f.arrayBuffer())),
                  ),
                undefined,
                true,
              );
              if (ok) done++;
              else
                toast.push({
                  tone: 'bad',
                  text: t('filesUploadFailed', { name: f.name }),
                });
            }
            if (done)
              toast.push({
                tone: 'ok',
                text: skipped
                  ? t('filesUploadedToast', { count: done, skipped })
                  : t('filesUploadedOnly', { count: done }),
              });
            else if (skipped && !valid.length)
              toast.push({
                tone: 'bad',
                text: t('filesUploadedToast', { count: 0, skipped }),
              });
          }}
        />
      )}
      {modal === 'move' && root && file && (
        <FileModals.Move
          initial={parentPath(file)}
          onClose={() => setModal(null)}
          onMove={async (dir) => {
            const to = joinPath(dir, baseName(file));
            if (to === file) return true;
            if (isReadOnlyPath(to)) {
              toast.push({ tone: 'bad', text: t('filesInvalidDir') });
              return false;
            }
            const ok = await run(
              () => api.moveFile(orgId, root, file, to),
              t('filesMoved', { name: baseName(file) }),
            );
            if (ok) afterRemoved(file, to);
            return ok;
          }}
        />
      )}
      {deleting && root && (
        <Dialog
          title={t('filesDeleteTitle', { name: baseName(deleting.path) })}
          message={`${t(deleting.isDir ? 'filesDeleteDir' : 'filesDeleteFile')}${t('filesDeleteWarn')}`}
          confirmLabel={t('filesDelete')}
          danger
          loading={deleteBusy}
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            const { path } = deleting;
            setDeleteBusy(true);
            const ok = await run(
              () => api.deleteFile(orgId, root, path),
              t('filesDeleted', { name: baseName(path) }),
            );
            setDeleteBusy(false);
            setDeleting(null);
            if (ok) afterRemoved(path);
          }}
        />
      )}
    </>
  );
}
