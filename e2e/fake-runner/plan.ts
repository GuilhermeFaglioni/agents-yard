/**
 * Contrato do CLI falso do E2E (spec docs/specs/passo-12/17-e2e-ci.md, R4): marcadores na mensagem decidem o
 * turno. Os testes do Playwright importam `marker` e `replies` daqui, então mensagem e resposta esperada nunca
 * divergem do que o CLI falso faz.
 */
export type MarkerKind = 'responder' | 'aprovar' | 'falhar-uma-vez';
export type Marker = { kind: MarkerKind; id: string };

const MARKER_RE =
  /\[e2e:(responder|aprovar|falhar-uma-vez):([A-Za-z0-9_-]{1,64})\]/g;

/** Texto do marcador para pôr na mensagem do canal. */
export const marker = (kind: MarkerKind, id: string) => `[e2e:${kind}:${id}]`;

/** Último marcador do prompt: o prompt pode trazer o histórico do canal, e a mensagem que disparou vem por último. */
export function findMarker(text: string): Marker | null {
  let found: Marker | null = null;
  for (const match of text.matchAll(MARKER_RE))
    found = { kind: match[1] as MarkerKind, id: match[2] as string };
  return found;
}

/** Comando que o marcador `aprovar` pede para rodar fora do sandbox (a política do gateway pede aprovação). */
export const approvalCommand = (id: string) => `echo e2e-${id}`;

export const replies = {
  none: 'Resposta do agente falso.',
  echo: (id: string) => `Resposta do agente falso: ${id}`,
  pending: (id: string) => `Pedi aprovação para rodar o comando (${id}).`,
  approved: (id: string) => `Comando aprovado e executado: ${id}`,
  denied: (id: string) => `Comando negado: ${id}`,
  failure: (id: string) => `Falha simulada pelo E2E (${id})`,
  recovered: (id: string) => `Deu certo na segunda tentativa: ${id}`,
};
