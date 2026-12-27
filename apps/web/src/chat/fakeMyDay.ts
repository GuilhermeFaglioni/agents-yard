import type { ChatApi } from './api';
import type { MyDayDTO } from './types';

const ago = (hours: number) =>
  new Date(Date.now() - hours * 3_600_000).toISOString();

/** "Meu dia" de demonstração (GUI-28): um item de cada tipo; no time, também o agente de outra pessoa. */
export function createFakeMyDay() {
  const yardie = { id: 'a1', name: 'Yardie', handle: 'yardie' };
  const bolt = { id: 'a2', name: 'Bolt', handle: 'bolt' };
  const day = (scope: 'me' | 'team'): MyDayDTO => ({
    scope,
    goals: [
      {
        id: 'mg1',
        agent: yardie,
        text: 'Publicar o site novo até sexta.',
        progress: 60,
        updatedAt: ago(2),
        risk: 'blocked',
      },
      {
        id: 'mg2',
        agent: yardie,
        text: 'Responder os clientes em até 1 hora.',
        progress: 35,
        updatedAt: ago(90),
        risk: 'stalled',
      },
      ...(scope === 'team'
        ? [
            {
              id: 'mg3',
              agent: bolt,
              text: 'Zerar a fila de revisão de PRs.',
              progress: 80,
              updatedAt: ago(1),
              risk: 'on_track' as const,
            },
          ]
        : []),
    ],
    blocked: [
      {
        kind: 'task',
        id: 't1',
        agent: yardie,
        title: 'Configurar o DNS do site',
        channelId: 'c1',
        blocker: {
          reason: 'Falta a chave do provedor de DNS.',
          needs: 'A chave da API do provedor.',
          code: null,
        },
        createdAt: ago(5),
      },
      {
        kind: 'run_failed',
        id: 'mr1',
        agent: yardie,
        channelId: 'c1',
        errorCode: 'brain_error',
        errorMessage: 'O modelo parou de responder no meio da execução.',
        retryable: true,
        createdAt: ago(3),
      },
    ],
    approvals: [],
    deliveries: [
      {
        id: 't9',
        title: 'Landing page publicada',
        agent: yardie,
        channelId: 'c1',
        completedAt: ago(20),
      },
    ],
  });
  const api: Pick<ChatApi, 'myDay' | 'decisions'> = {
    decisions: async () => ({ approvals: [], questions: [] }),
    myDay: async (_orgId, scope = 'me') => day(scope),
  };
  return { api };
}
