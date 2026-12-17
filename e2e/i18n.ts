/**
 * Textos PT-BR da interface, lidos do i18n real da web (spec docs/specs/passo-12/17-e2e-ci.md): os testes novos
 * localizam por papel e rótulo com estes textos, então mudar um texto na web não quebra o E2E por divergência.
 */
import i18n from '../apps/web/src/i18n/index.ts';

export const t = i18n.getFixedT('pt-BR');
