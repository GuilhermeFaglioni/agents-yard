# Fatia 06 — UI: avatar do agente

**Dono:** frontend (Claude Sonnet 5.5). **Depende de:** nada. **Branch:** `passo-1/06-ui-avatar`.

## Objetivo
O componente React do avatar vetorial do agente em `packages/ui`, a partir da referência aprovada.

## Referências obrigatórias
`design/design-system.md` §8.1, `design/explorations/21-avatar-builder-vetorial.html` (desenho, opções e
estados), `design/tokens.css` (tamanhos, raio, fundos de estado).

## Fora de escopo
O construtor interativo (fica para a ficha do agente). Avatar de pessoa (círculo com inicial, simples,
pode ficar na fatia 05).

## Requisitos
- **R1** `<AgentAvatar config={AvatarConfig | null} state={AgentState} size={number} label={string} />`,
  SVG inline, sem imagens externas.
- **R2** `AvatarConfig` tipado conforme o JSON do §8.1, com validação (Zod) e `defaultAvatarConfig(seed)`
  determinístico a partir do id do agente (mesma entrada → mesmo avatar), para agentes sem config.
- **R3** `AgentState = idle | running | waiting | typing | done | blocked | paused`, com figurino,
  props, fundo e animação conforme a tabela do §8.1; troca de figurino por estado desligável (`outfitByState`).
- **R4** Regras de tamanho do §8.1: abaixo de 36 px o indicador de estado vira ponto colorido; a 24 px a
  identidade vem de cabelo, pele e fundo.
- **R5** Regras de camadas: ordem do rosto, itens de cabeça que cobrem o cabelo, barba e bigode (§8.1).
- **R6** `prefers-reduced-motion` desliga animações; figurino e props continuam indicando o estado.
- **R7** Acessível: `role="img"` com `aria-label` incluindo nome e estado (traduzível pelo chamador).

## Seams
- Funções puras: `parseAvatarConfig`, `defaultAvatarConfig`, `layersFor(config, state, size)` (lista
  ordenada de camadas). Testes nelas; o componente só desenha as camadas.

## Critérios de aceite
- **A1** `defaultAvatarConfig("abc")` é igual em duas chamadas e diferente de `defaultAvatarConfig("xyz")`
  (com alta probabilidade; testar um caso fixo).
- **A2** `parseAvatarConfig` rejeita valores fora das opções e aceita um JSON válido do §8.1.
- **A3** `layersFor` com boné/gorro não inclui a camada de cabelo de cima, mas inclui as laterais; com fone, inclui.
- **A4** `layersFor` com barba coloca a boca acima da barba; com bigode, o bigode fica entre nariz e boca.
- **A5** Para cada estado, `layersFor` inclui os props da tabela do §8.1 (ex.: `running` → fone e notebook),
  e com `outfitByState: false` não inclui o figurino do estado.
- **A6** `size < 36` usa o indicador em ponto.
- **A7** Renderização SSR (`renderToString`) gera SVG com `role="img"` e o `aria-label` passado.

## Verificação
`bun test` do pacote ui, `bun run typecheck`, `bun run lint`.
