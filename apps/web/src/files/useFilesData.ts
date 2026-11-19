import { useQuery } from '@tanstack/react-query';
import { ApiError, type ChatApi } from '../chat/api';
import type { FileEntry, FileRoot } from '../chat/types';
import { rootParam } from './model';

/** Chaves sob `['files', orgId]`: `file.changed` e a reconexão invalidam tudo de uma vez. */
export const dirKey = (orgId: string, root: FileRoot, path: string) =>
  ['files', orgId, rootParam(root), 'dir', path] as const;
export const contentKey = (orgId: string, root: FileRoot, path: string) =>
  ['files', orgId, rootParam(root), 'content', path] as const;

export const isOffline = (e: unknown) =>
  e instanceof ApiError && (e.status === 503 || e.code === 'machine_offline');

const retry = (n: number, e: unknown) => !isOffline(e) && n < 1;

export const sortEntries = (entries: FileEntry[]) =>
  [...entries].sort(
    (a, b) =>
      Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
      a.name.localeCompare(b.name),
  );

export function useDir(
  api: ChatApi,
  orgId: string,
  root: FileRoot | null,
  path: string,
  enabled = true,
) {
  return useQuery({
    queryKey: root ? dirKey(orgId, root, path) : ['files', orgId, 'none'],
    queryFn: async () =>
      sortEntries(await api.listFiles(orgId, root as FileRoot, path)),
    enabled: enabled && !!root && !!orgId,
    retry,
  });
}

export function useContent(
  api: ChatApi,
  orgId: string,
  root: FileRoot,
  path: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: contentKey(orgId, root, path),
    queryFn: () => api.readFile(orgId, root, path),
    enabled,
    retry,
  });
}
