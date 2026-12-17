import { describe, expect, it } from 'bun:test';
import { TOOL_NAMES } from '../chat/types';
import {
  AGENT_TEMPLATES,
  TEMPLATE_LANGS,
  templateDraft,
  templateLang,
} from './templates';

// mesmas regras do servidor (apps/server/src/app.ts: agentCreateInput, ruleTextInput; engine GOAL_TEXT_MAX)
const HANDLE_RE = /^[a-z0-9_]{2,32}$/;
const CONTROL = /[\p{Cc}\p{Cf}]/u;
const len = (s: string) => Array.from(s.trim()).length;

describe('catálogo de templates', () => {
  it('A1: tem dev, content, support e personal, completos em PT-BR e EN-US e diferentes entre as línguas', () => {
    expect(AGENT_TEMPLATES.map((t) => t.id)).toEqual([
      'dev',
      'content',
      'support',
      'personal',
    ]);
    expect([...TEMPLATE_LANGS]).toEqual(['pt-BR', 'en-US']);
    for (const t of AGENT_TEMPLATES) {
      for (const lang of TEMPLATE_LANGS) {
        const c = t.content[lang];
        for (const field of [
          'name',
          'handle',
          'description',
          'instructions',
        ] as const)
          expect([t.id, lang, field, c[field].trim().length > 0]).toEqual([
            t.id,
            lang,
            field,
            true,
          ]);
        expect(c.rules.length).toBeGreaterThan(0);
        expect(c.goals.length).toBeGreaterThan(0);
      }
      const pt = t.content['pt-BR'];
      const en = t.content['en-US'];
      expect(en.instructions).not.toBe(pt.instructions);
      expect(en.description).not.toBe(pt.description);
      expect(en.rules.length).toBe(pt.rules.length);
      expect(en.goals.length).toBe(pt.goals.length);
      en.rules.forEach((r, i) => {
        expect(r).not.toBe(pt.rules[i]);
      });
      en.goals.forEach((g, i) => {
        expect(g).not.toBe(pt.goals[i]);
      });
    }
  });

  it('A2: nenhum template pede segredo e as ferramentas são nativas', () => {
    const SECRET_KEY =
      /secret|token|password|senha|chave|key|credential|env|connector/i;
    const ASKS_SECRET =
      /\b(informe|informar|cole|colar|digite|digitar|forneça|fornecer|envie|enviar|paste|enter|provide|type|send|share)\b[^.]{0,40}\b(senha|token|chave|api key|segredo|password|secret|credencial|credential)/i;
    for (const t of AGENT_TEMPLATES) {
      for (const k of Object.keys(t)) expect(k).not.toMatch(SECRET_KEY);
      for (const lang of TEMPLATE_LANGS) {
        const c = t.content[lang];
        for (const k of Object.keys(c)) expect(k).not.toMatch(SECRET_KEY);
        for (const text of [
          c.name,
          c.description,
          c.instructions,
          ...c.rules,
          ...c.goals,
        ])
          expect([t.id, lang, text, ASKS_SECRET.test(text)]).toEqual([
            t.id,
            lang,
            text,
            false,
          ]);
      }
      expect(t.tools.length).toBeGreaterThan(0);
      for (const tool of t.tools)
        expect(TOOL_NAMES as readonly string[]).toContain(tool);
      expect(new Set(t.tools).size).toBe(t.tools.length);
    }
  });

  it('A3: todo template passa nas validações do servidor nas duas línguas', () => {
    for (const t of AGENT_TEMPLATES)
      for (const lang of TEMPLATE_LANGS) {
        const c = t.content[lang];
        expect(c.handle).toMatch(HANDLE_RE);
        expect(c.name.trim().length).toBeLessThanOrEqual(80);
        expect(c.description.length).toBeLessThanOrEqual(280);
        expect(c.instructions.length).toBeLessThanOrEqual(20_000);
        expect(c.rules.length).toBeLessThanOrEqual(50);
        for (const r of c.rules) {
          expect(CONTROL.test(r)).toBe(false);
          expect(len(r)).toBeGreaterThanOrEqual(1);
          expect(len(r)).toBeLessThanOrEqual(500);
        }
        expect(c.goals.length).toBeLessThanOrEqual(20);
        for (const g of c.goals) {
          expect(len(g)).toBeGreaterThanOrEqual(1);
          expect(len(g)).toBeLessThanOrEqual(500);
        }
      }
  });

  it('A4: língua do rascunho, handle único e cópia independente do catálogo', () => {
    expect(templateLang('en-US')).toBe('en-US');
    expect(templateLang('en')).toBe('en-US');
    expect(templateLang('pt-BR')).toBe('pt-BR');
    expect(templateLang('fr')).toBe('pt-BR');
    expect(templateLang(undefined)).toBe('pt-BR');
    const dev = AGENT_TEMPLATES[0];
    if (!dev) throw new Error('sem template');
    const free = templateDraft(dev, 'pt-BR', []);
    expect(free.handle).toBe('dev');
    expect(free.name).toBe(dev.content['pt-BR'].name);
    expect(free.tools).toEqual([...dev.tools]);
    expect(templateDraft(dev, 'pt-BR', ['dev']).handle).toBe('dev_2');
    expect(templateDraft(dev, 'pt-BR', ['dev', 'dev_2']).handle).toBe('dev_3');
    expect(templateDraft(dev, 'en-US', []).instructions).toBe(
      dev.content['en-US'].instructions,
    );
    free.rules.push('extra');
    free.tools.pop();
    expect(dev.content['pt-BR'].rules).not.toContain('extra');
    expect(templateDraft(dev, 'pt-BR', []).tools).toEqual([...dev.tools]);
  });
});
