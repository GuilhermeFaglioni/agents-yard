import { useQuery } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import { pendingKey } from './taskCache';

/** "Minhas pendências" (criadas por mim, em `blocked`/`in_review`): contagem da barra lateral. */
export function usePendingCount(api: ChatApi, orgId: string): number {
  const pending = useQuery({
    queryKey: pendingKey(orgId),
    queryFn: () => api.tasks(orgId, { mine: true }),
    enabled: !!orgId,
  });
  return pending.data?.length ?? 0;
}
