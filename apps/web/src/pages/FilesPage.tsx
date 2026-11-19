import { getRouteApi, useNavigate } from '@tanstack/react-router';
import type { ChatApi } from '../chat/api';
import { type FilesSearch, FilesView } from '../files/FilesView';

const route = getRouteApi('/app/files');

const clean = (s: FilesSearch): { root?: string; file?: string } => ({
  ...(s.root ? { root: s.root } : {}),
  ...(s.file ? { file: s.file } : {}),
});

export function FilesPage() {
  const { api, me } = route.useRouteContext();
  const search = route.useSearch();
  const navigate = useNavigate();
  return (
    <FilesPageView
      api={api}
      orgId={me.orgs[0]?.id ?? ''}
      search={search}
      onSearch={(next) => void navigate({ to: '/files', search: clean(next) })}
    />
  );
}

export function FilesPageView(p: {
  api: ChatApi;
  orgId: string;
  search: FilesSearch;
  onSearch: (next: FilesSearch) => void;
}) {
  return <FilesView {...p} />;
}
