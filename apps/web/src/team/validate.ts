import type { AgentDTO, Effort } from '../chat/types';

/** Modelos oferecidos no seletor (§7); vazio = padrão do CLI. */
export const MODEL_OPTIONS = [
  'claude-haiku-5-5',
  'claude-sonnet-5-5',
  'claude-opus-5-5',
] as const;
export const EFFORT_OPTIONS: Effort[] = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

export const DESCRIPTION_MAX = 280;
export const HANDLE_RE = /^[a-z0-9_]{2,32}$/;

export type AgentFormValues = {
  name: string;
  handle: string;
  description: string;
  instructions: string;
  /** '' = padrão do CLI */
  model: string;
  /** '' = padrão do CLI */
  effort: string;
};
export type AgentFormErrors = Partial<
  Record<'name' | 'handle' | 'description', string>
>;

/** Devolve a chave i18n de cada campo inválido. */
export function validateAgentForm(v: AgentFormValues): AgentFormErrors {
  const errors: AgentFormErrors = {};
  if (!v.name.trim()) errors.name = 'errNameRequired';
  if (!HANDLE_RE.test(v.handle)) errors.handle = 'errHandleInvalid';
  if (v.description.length > DESCRIPTION_MAX)
    errors.description = 'errDescriptionLong';
  return errors;
}

/** Só agentes que são membros do canal podem ser chefe. */
export const chiefOptions = (all: AgentDTO[], memberIds: string[]) =>
  all.filter((a) => memberIds.includes(a.id));

/** Sugestão de handle a partir do nome: minúsculas, sem acento, `[a-z0-9_]`, até 32 caracteres. */
export function suggestHandle(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
}
