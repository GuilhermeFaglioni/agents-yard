import type { TaskDTO, TaskEventDTO } from '../chat/types';

export const taskFixture = (over: Partial<TaskDTO> = {}): TaskDTO => ({
  id: 't1',
  channelId: 'c1',
  title: 'Revisar o README',
  description: 'Ver **links** quebrados',
  criteria: [
    { id: 'c1', text: 'Sem links quebrados' },
    { id: 'c2', text: 'Seção de instalação revisada' },
  ],
  status: 'in_progress',
  assignee: {
    kind: 'agent',
    id: 'a2',
    handle: 'revisor',
    name: 'Revisor',
    avatar: null,
  },
  verifier: { id: 'a1', handle: 'yardie', name: 'Yardie' },
  createdBy: { kind: 'member', id: 'm1', name: 'Ana' },
  sourceMessageId: null,
  origin: { channelId: 'c1', channelName: 'geral', messageId: null },
  parentTaskId: null,
  rootTaskId: null,
  blocker: null,
  attempts: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  completedAt: null,
  subtasks: [],
  progress: { done: 0, total: 0 },
  hasBlockedChild: false,
  ...over,
});

export const eventFixture = (
  over: Partial<TaskEventDTO> & Pick<TaskEventDTO, 'kind' | 'seq'>,
): TaskEventDTO => ({
  id: `e${over.seq}`,
  taskId: 't1',
  actor: { kind: 'agent', id: 'a2', name: 'Revisor' },
  data: {},
  createdAt: `2026-01-01T10:00:${String(over.seq).padStart(2, '0')}.000Z`,
  ...over,
});
