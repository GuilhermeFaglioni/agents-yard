/**
 * WhatsApp · fatia 3 (docs/specs/whatsapp/03-resumos-e-avisos.md, R4). Classificador barato, sem
 * modelo: marca mensagens que pedem a atenção do dono. Na dúvida, não marca.
 */
export const WHATSAPP_ATTENTION_KINDS = [
  'question',
  'complaint',
  'deadline',
  'quote',
] as const;
export type WhatsappAttention = (typeof WHATSAPP_ATTENTION_KINDS)[number];

const QUOTE =
  /\b(or[cç]amento|quanto (custa|fica|sai|cobra|[eé])|qual (o )?(valor|pre[cç]o)|pre[cç]o|cota[cç][aã]o|how much|quote|price)\b/iu;
const COMPLAINT =
  /\b(reclama[cç][aã]o|reclamar|insatisfeit[oa]|p[eé]ssim[oa]|absurdo|decepcionad[oa]|n[aã]o funciona|parou de funcionar|com defeito|quebrad[oa]|atrasad[oa]|cad[eê] (o|a|meu|minha)|ningu[eé]m (me )?respond|estou esperando|reembolso|devolu[cç][aã]o|cancelar|terrible|refund|not working|broken)\b/iu;
const DEADLINE =
  /\b(urgente|urg[eê]ncia|prazo|at[eé] (hoje|amanh[aã]|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo|o fim do dia|meio-dia|\d{1,2}h|\d{1,2}[/:]\d{2})|hoje ainda|o quanto antes|asap|deadline|vence (hoje|amanh[aã])|vencimento)\b/iu;
const QUESTION_START =
  /^(voc[eê]|vc|tu|consegue|pode|poderia|podemos|d[aá] pra|da para|tem como|sabe|vai|vem|quando|onde|qual|quais|quanto|quantos|como|por ?que|porque|ser[aá] que|ainda|j[aá]|t[aá]|est[aá]|confirma|combinado|can you|could you|will you|do you|are you|when|where|what|how|why)\b/iu;

export function classifyWhatsappAttention(text: string): WhatsappAttention[] {
  const clean = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (Array.from(clean).length < 3) return [];
  const found = new Set<WhatsappAttention>();
  const sentences = clean.split(/(?<=[.!?\n])\s+/);
  if (
    clean.includes('?') ||
    sentences.some(
      (s) =>
        QUESTION_START.test(s) &&
        /[?]|\b(me (diz|fala|avisa|confirma)|por favor)\b/iu.test(s),
    )
  )
    found.add('question');
  if (COMPLAINT.test(clean)) found.add('complaint');
  if (DEADLINE.test(clean)) found.add('deadline');
  if (QUOTE.test(clean)) found.add('quote');
  return WHATSAPP_ATTENTION_KINDS.filter((kind) => found.has(kind));
}
