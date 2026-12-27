import type { RunErrorCode } from './types';

type Lang = 'pt-BR' | 'en-US';

const texts: Record<RunErrorCode, Record<Lang, string>> = {
  help_timeout: {
    'pt-BR': 'Ninguém assumiu o pedido de ajuda a tempo.',
    'en-US': 'Nobody answered the help request in time.',
  },
  machine_offline: {
    'pt-BR': 'A máquina do agente está offline.',
    'en-US': "The agent's machine is offline.",
  },
  cli_missing: {
    'pt-BR': 'O Claude Code não está instalado na máquina.',
    'en-US': 'Claude Code is not installed on the machine.',
  },
  cli_not_logged_in: {
    'pt-BR': 'O Claude Code não está autenticado na máquina.',
    'en-US': 'Claude Code is not signed in on the machine.',
  },
  plan_limit: {
    'pt-BR': 'O limite do plano foi atingido.',
    'en-US': 'The plan limit was reached.',
  },
  provider_rejected: {
    'pt-BR':
      'O provedor de IA recusou o pedido. Confira a chave ou o login, o crédito e o modelo em Configurações → Modelos de IA.',
    'en-US':
      'The AI provider refused the request. Check the key or sign-in, credit and model in Settings → AI models.',
  },
  session_lost: {
    'pt-BR': 'A sessão do agente foi perdida.',
    'en-US': "The agent's session was lost.",
  },
  timeout: {
    'pt-BR': 'A execução demorou demais.',
    'en-US': 'The run took too long.',
  },
  crashed: {
    'pt-BR': 'A execução falhou inesperadamente.',
    'en-US': 'The run crashed unexpectedly.',
  },
  canceled: {
    'pt-BR': 'A execução foi cancelada.',
    'en-US': 'The run was canceled.',
  },
  protocol: {
    'pt-BR': 'Erro de comunicação com a máquina.',
    'en-US': 'Communication error with the machine.',
  },
  empty_reply: {
    'pt-BR': 'O agente respondeu em branco.',
    'en-US': 'The agent sent an empty reply.',
  },
  unknown: {
    'pt-BR': 'Erro desconhecido.',
    'en-US': 'Unknown error.',
  },
  stale: {
    'pt-BR': 'A execução parou de responder.',
    'en-US': 'The run stopped responding.',
  },
  budget_exceeded: {
    'pt-BR': 'O orçamento do agente estourou e ele foi pausado.',
    'en-US': "The agent's budget ran out and it was paused.",
  },
};

export function runErrorText(code: RunErrorCode | null, lang: Lang): string {
  return texts[code ?? 'unknown'][lang];
}

import type { AgentState } from '@agents-yard/ui';
import type { RunStatus } from './types';

export const DONE_VISIBLE_MS = 3000;

/**
 * Estado do avatar (fatia 06): efêmero, derivado do status do servidor. Terminal só aparece
 * por 3 s (`flash`): `done` (terminou bem) ou `blocked` (falhou / último passo falhou); depois `idle`.
 * `queued` vira `idle` com rótulo "na fila".
 */
export function agentStateFor(
  status: RunStatus,
  hasDelta: boolean,
  flash?: 'done' | 'blocked',
): { state: AgentState; queued: boolean } {
  switch (status) {
    case 'queued':
      return { state: 'idle', queued: true };
    case 'running':
      return { state: hasDelta ? 'typing' : 'running', queued: false };
    case 'waiting_approval':
    case 'waiting_input':
    case 'waiting_agents':
    case 'waiting_human':
      return { state: 'waiting', queued: false };
    case 'done':
    case 'failed':
      return { state: flash ?? 'idle', queued: false };
    case 'canceled':
      return { state: 'idle', queued: false };
  }
}
