# Fatia 06 — UI: tokens, estilos e avatar do agente

**Dono:** frontend (Claude Sonnet 5.5). **Depende de:** nada. **Branch:** `passo-1-06-ui-avatar`.

## Objetivo

Preparar `packages/ui` como pacote React com os tokens do design system e entregar o componente do
avatar vetorial do agente, a partir da referência aprovada.

## Referências obrigatórias

`design/design-system.md` §8.1, `design/explorations/21-avatar-builder-vetorial.html` (desenho, opções e
estados), `design/tokens.css`.

## Fora de escopo

O construtor interativo (fica para a ficha do agente). Avatar de pessoa (fatia 05).

## Requisitos

- **R1** `packages/ui` configurado para React: `jsx: react-jsx`, `src/**/*.tsx` no tsconfig, `react` e
  `react-dom` como `peerDependencies` (e `devDependencies` para testes), `zod` como dependência.
- **R2** **Tokens no pacote:** `packages/ui/src/styles/tokens.css` passa a ser a fonte da verdade (cópia
  de `design/tokens.css` **sem** o `@import` do Google Fonts); `design/tokens.css` fica só com um
  comentário apontando para o novo arquivo, e `design/design-system.md` é atualizado nessa referência.
  As fontes Onest e Geist Mono entram via `@fontsource` (só os pesos usados). `packages/ui` exporta
  `@agents-yard/ui/styles.css` (tokens + fontes + CSS do avatar).
- **R3** `<AgentAvatar config={AvatarConfig | null} seed={string} state={AgentState} size={number}
  label={string} outfitByState?={boolean} />`, SVG inline. Com `config` nulo usa
  `defaultAvatarConfig(seed)`. `outfitByState` é prop (padrão `true`), **não** campo do JSON salvo.
- **R4** `AvatarConfig` tipado conforme o JSON do §8.1, validado com Zod (`parseAvatarConfig`);
  `defaultAvatarConfig(seed)` determinístico.
- **R5** `AgentState = idle | running | waiting | typing | done | blocked | paused`, com figurino, props,
  fundo (o fundo do agente usa a saturação/luminosidade `34% 40%` do builder) e animação conforme §8.1.
- **R6** Tamanhos (§8.1): abaixo de 36 px o indicador de estado vira ponto colorido; a 24 px a
  identidade vem de cabelo, pele e fundo.
- **R7** Camadas (§8.1): ordem do rosto, itens de cabeça que cobrem o cabelo de cima, barba e bigode.
- **R8** IDs internos do SVG (ex.: `clipPath`) gerados com `useId()` — sem contador global — para SSR
  e várias instâncias na mesma página.
- **R9** `prefers-reduced-motion` desliga animações; figurino e props continuam indicando o estado.
- **R10** `role="img"` com `aria-label` = `label` recebido.

## Seams

- Funções puras: `parseAvatarConfig`, `defaultAvatarConfig`, `layersFor(config, state, { size, outfitByState })`
  (lista ordenada de camadas). O componente só desenha as camadas.

## Critérios de aceite

- **A1** `defaultAvatarConfig("abc")` é estável entre chamadas; para dois seeds fixos diferentes dá configs diferentes.
- **A2** `parseAvatarConfig` rejeita valor fora das opções e aceita um JSON válido do §8.1.
- **A3** `layersFor` com boné/gorro/gorro de dormir não inclui o cabelo de cima, mas inclui as laterais e
  o cabelo longo de trás; com fone ou laço, inclui o cabelo de cima.
- **A4** Com barba, a boca fica acima da barba; com bigode, o bigode fica entre nariz e boca e a boca desce.
- **A5** Para cada estado, `layersFor` inclui os props da tabela do §8.1 (ex.: `running` → fone e
  notebook); com `outfitByState: false`, não inclui o figurino do estado.
- **A6** `size < 36` usa o indicador em ponto.
- **A7** `renderToString` de duas instâncias na mesma árvore gera IDs de `clipPath` distintos, `role="img"`
  e o `aria-label` passado.
- **A8** O CSS exportado não contém `fonts.googleapis.com`.

## Verificação

Testes do pacote ui, `bun run typecheck`, `bun run lint`.
