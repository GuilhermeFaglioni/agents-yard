import { describe, expect, it } from 'bun:test';
import { passo12pwa } from '../i18n/passo12pwa';
import { buildNotification, parsePayload, safeUrl } from './notification';

const ORIGIN = 'https://yard.example';
const base = {
  v: 1,
  tag: 'approval:ap1',
  url: '/channels/c1',
  locale: 'pt-BR',
} as const;

describe('notificação push no service worker (spec passo-12/16)', () => {
  it('A10: aprovação com detalhes em PT-BR traz agente, título, tag, ícone e destino', () => {
    const n = buildNotification(
      parsePayload({
        ...base,
        kind: 'approval',
        agent: 'Yardie',
        title: 'Rodar npm publish',
      }),
    );
    expect(n.title).toBe('Aprovação pendente');
    expect(n.options).toEqual({
      body: 'Yardie pede sua aprovação: Rodar npm publish',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: 'approval:ap1',
      lang: 'pt-BR',
      data: { url: '/channels/c1' },
    });
  });
  it('A10: cada tipo em PT-BR e EN-US, com e sem detalhes', () => {
    for (const locale of ['pt-BR', 'en-US'] as const) {
      const t = passo12pwa[locale];
      const cases = [
        [
          'approval',
          t.pushApprovalTitle,
          t.pushApprovalBody,
          t.pushApprovalBodyTitle,
          t.pushApprovalBodyPlain,
        ],
        [
          'blocked',
          t.pushBlockedTitle,
          t.pushBlockedBody,
          t.pushBlockedBodyTitle,
          t.pushBlockedBodyPlain,
        ],
        [
          'done',
          t.pushDoneTitle,
          t.pushDoneBody,
          t.pushDoneBodyTitle,
          t.pushDoneBodyPlain,
        ],
      ] as const;
      for (const [kind, title, full, onlyTitle, plain] of cases) {
        const p = { ...base, locale, kind };
        const fill = (s: string) =>
          s.replace('{{agent}}', 'Ana').replace('{{title}}', 'Site');
        expect(
          buildNotification(
            parsePayload({ ...p, agent: 'Ana', title: 'Site' }),
          ),
        ).toMatchObject({
          title,
          options: { body: fill(full), lang: locale },
        });
        expect(
          buildNotification(parsePayload({ ...p, title: 'Site' })).options.body,
        ).toBe(fill(onlyTitle));
        expect(buildNotification(parsePayload(p)).options.body).toBe(plain);
      }
      expect(
        buildNotification(parsePayload({ ...base, locale, kind: 'test' })),
      ).toMatchObject({
        title: t.pushTestTitle,
        options: { body: t.pushTestBody },
      });
    }
  });
  it('A10: payload inválido vira a notificação genérica do app', () => {
    for (const bad of [
      null,
      'texto',
      { v: 2, kind: 'approval' },
      { ...base, kind: 'dm' },
      { ...base, kind: 'done', url: 3 },
    ]) {
      const n = buildNotification(parsePayload(bad));
      expect(n.title).toBe(passo12pwa['pt-BR'].pushGenericTitle);
      expect(n.options.body).toBe(passo12pwa['pt-BR'].pushGenericBody);
      expect(n.options.data).toEqual({ url: '/' });
    }
  });
  it('A10: idioma desconhecido cai em PT-BR e textos longos são cortados', () => {
    const n = buildNotification(
      parsePayload({
        ...base,
        locale: 'fr-FR',
        kind: 'done',
        title: 'x'.repeat(200),
      }),
    );
    expect(n.options.lang).toBe('pt-BR');
    expect(n.options.body.length).toBeLessThanOrEqual(120);
  });
  it('A11: só caminhos da própria origem viram destino; o resto vira /', () => {
    expect(safeUrl('/tasks?task=t1', ORIGIN)).toBe(`${ORIGIN}/tasks?task=t1`);
    expect(safeUrl('https://evil.example/x', ORIGIN)).toBe(`${ORIGIN}/`);
    expect(safeUrl('//evil.example/x', ORIGIN)).toBe(`${ORIGIN}/`);
    expect(safeUrl('javascript:alert(1)', ORIGIN)).toBe(`${ORIGIN}/`);
    expect(safeUrl(undefined, ORIGIN)).toBe(`${ORIGIN}/`);
  });
});
