/**
 * Notificação push montada no service worker (spec passo-12/16, R10–R12). O servidor manda só o tipo,
 * o destino e (se o dispositivo permitir) o nome do agente e o título; o texto sai daqui, no idioma do
 * dispositivo, com as chaves de `i18n/passo12pwa.ts`.
 */
import { passo12pwa } from '../i18n/passo12pwa';

export const PUSH_KINDS = [
  'approval',
  'blocked',
  'done',
  'whatsapp',
  'test',
] as const;
export type PushKind = (typeof PUSH_KINDS)[number];
export type PushLocale = keyof typeof passo12pwa;
export type PushPayload = {
  v: 1;
  kind: PushKind;
  tag: string;
  url: string;
  locale: PushLocale;
  agent?: string;
  title?: string;
};
export type BuiltNotification = {
  title: string;
  options: {
    body: string;
    icon: string;
    badge: string;
    tag?: string;
    lang: PushLocale;
    data: { url: string };
  };
};

const ICON = '/icon-192.png';
const str = (v: unknown, max: number) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

/** Valida o JSON recebido; qualquer coisa fora do contrato vira `null` (notificação genérica). */
export function parsePayload(raw: unknown): PushPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || !PUSH_KINDS.includes(r.kind as PushKind)) return null;
  if (typeof r.url !== 'string' || typeof r.tag !== 'string') return null;
  const locale: PushLocale = r.locale === 'en-US' ? 'en-US' : 'pt-BR';
  const agent = str(r.agent, 40);
  const title = str(r.title, 80);
  return {
    v: 1,
    kind: r.kind as PushKind,
    tag: r.tag.slice(0, 120),
    url: r.url,
    locale,
    ...(agent ? { agent } : {}),
    ...(title ? { title } : {}),
  };
}

const fill = (template: string, vars: Record<string, string>) =>
  template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? '');
const clip = (s: string, max: number) =>
  s.length > max ? `${s.slice(0, max - 1)}…` : s;

type Texts = (typeof passo12pwa)['pt-BR'];
const KEYS: Record<
  Exclude<PushKind, 'test'>,
  [keyof Texts, keyof Texts, keyof Texts, keyof Texts]
> = {
  approval: [
    'pushApprovalTitle',
    'pushApprovalBody',
    'pushApprovalBodyTitle',
    'pushApprovalBodyPlain',
  ],
  blocked: [
    'pushBlockedTitle',
    'pushBlockedBody',
    'pushBlockedBodyTitle',
    'pushBlockedBodyPlain',
  ],
  done: [
    'pushDoneTitle',
    'pushDoneBody',
    'pushDoneBodyTitle',
    'pushDoneBodyPlain',
  ],
  whatsapp: [
    'pushWhatsappTitle',
    'pushWhatsappBody',
    'pushWhatsappBodyTitle',
    'pushWhatsappBodyPlain',
  ],
};

export function buildNotification(
  payload: PushPayload | null,
): BuiltNotification {
  const locale = payload?.locale ?? 'pt-BR';
  const t = passo12pwa[locale];
  const base = { icon: ICON, badge: ICON, lang: locale };
  if (!payload)
    return {
      title: t.pushGenericTitle,
      options: { ...base, body: t.pushGenericBody, data: { url: '/' } },
    };
  let title: string;
  let body: string;
  if (payload.kind === 'test') {
    title = t.pushTestTitle;
    body = t.pushTestBody;
  } else {
    const [titleKey, full, onlyTitle, plain] = KEYS[payload.kind];
    title = t[titleKey];
    const vars = { agent: payload.agent ?? '', title: payload.title ?? '' };
    body =
      payload.agent && payload.title
        ? fill(t[full], vars)
        : payload.title
          ? fill(t[onlyTitle], vars)
          : t[plain];
  }
  return {
    title,
    options: {
      ...base,
      body: clip(body, 120),
      tag: payload.tag,
      data: { url: payload.url },
    },
  };
}

/** Destino absoluto do toque: só caminhos da própria origem; o resto vira a raiz do app. */
export function safeUrl(url: unknown, origin: string): string {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//'))
    return `${origin}/`;
  try {
    const parsed = new URL(url, origin);
    return parsed.origin === origin ? parsed.href : `${origin}/`;
  } catch {
    return `${origin}/`;
  }
}
