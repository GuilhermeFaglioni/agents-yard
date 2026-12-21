import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import { useToast } from '../ui/Toast';
import { conversationsKey } from './model';

/** Conversas do canal; o `conversation.updated` revalida em `useTeamRealtime`. */
export function useConversations(
  api: ChatApi,
  orgId: string,
  channelId: string,
) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const enabled = !!api.conversations;
  const query = useQuery({
    queryKey: conversationsKey(orgId, channelId),
    queryFn: () => api.conversations?.(orgId, channelId) ?? [],
    enabled,
  });
  const stop = async (conversationId: string) => {
    try {
      await api.stopConversation?.(orgId, conversationId);
    } catch {
      toast.push({ tone: 'bad', text: t('convStopFailed') });
    } finally {
      // 409 (já encerrada) e sucesso convergem para o estado do servidor
      void qc.invalidateQueries({
        queryKey: conversationsKey(orgId, channelId),
      });
    }
  };
  return { conversations: query.data ?? [], stop };
}
