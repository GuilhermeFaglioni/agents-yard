---
name: Agents Yard
description: Espaço de trabalho de pessoas e agentes, desenhado como uma linha de transporte: paradas no caminho e só dois terminais válidos, entregue ou impedimento.
colors:
  paper: "#f4f7fb"
  paper-surface: "#fcfeff"
  paper-sunk: "#ebf1f7"
  paper-sunk-deep: "#dee5ee"
  ink: "#111b28"
  ink-muted: "#4a5666"
  ink-subtle: "#586474"
  enamel: "#0b264a"
  enamel-night: "#030c1d"
  enamel-ink: "#edf2f8"
  cobalt: "#1f57d3"
  cobalt-night: "#5fa7ff"
  signal: "#fbd530"
  delivered: "#007840"
  waiting: "#895700"
  blocked: "#b7191c"
  info: "#006aa0"
  night: "#10161f"
  night-surface: "#161f2a"
  night-sunk: "#1f2835"
  night-ink: "#e6ecf2"
  line-blue: "#2f6fe0"
  line-green: "#0d9a5b"
  line-amber: "#d98a00"
  line-red: "#d63f33"
  line-magenta: "#b43fb0"
  line-teal: "#0a8fa6"
typography:
  title:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  heading:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 650
    lineHeight: 1.3
  body:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.3
  caption:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.3
  data:
    fontFamily: "Geist Mono, ui-monospace, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
rounded:
  xs: "4px"
  sm: "6px"
  md: "10px"
  lg: "14px"
  pill: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "6": "24px"
  "8": "32px"
components:
  button-primary:
    backgroundColor: "{colors.cobalt}"
    textColor: "#ffffff"
    rounded: "{rounded.sm}"
    height: "36px"
    padding: "0 14px"
  button-secondary:
    backgroundColor: "{colors.paper-surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "36px"
    padding: "0 14px"
  nav-item:
    textColor: "{colors.enamel-ink}"
    rounded: "{rounded.sm}"
    height: "36px"
    padding: "0 10px"
  card:
    backgroundColor: "{colors.paper-surface}"
    rounded: "{rounded.lg}"
    padding: "16px"
---

# Design System: Agents Yard

## Overview

**Norte criativo: "A Linha".** Sinalização e mapas de linha de transporte: o trabalho é um percurso com paradas e só dois terminais válidos, **Entregue** (critério cumprido e verificável) e **Impedimento** (escalado com clareza). Isso é o princípio 1 de PRODUCT.md ("terminar é o produto") virado forma visual.

Modo Operate: é um app de uso diário, então o mundo entra por quatro coisas só (tipo, paleta, densidade e uma assinatura) e nunca muda a navegação nem os controles, que seguem o padrão que qualquer pessoa já conhece (lateral, abas, botões, campos).

- **Lateral em esmalte azul-profundo** nos dois temas (como placa de estação); conteúdo em papel azul-gelo no claro e azul-noite no escuro. A cena física: escritório com luz do dia no desktop e celular à noite, por isso os dois temas são de primeira classe (o padrão salvo continua escuro; seguir o tema do sistema fica para a migração).
- **Estratégia de cor Committed na lateral, Restrained no conteúdo.** Cobalto só para ação primária, seleção e foco. Amarelo-sinal só para "você está aqui" (canal atual, não lido, parada atual). Verde, âmbar e vermelho só para estado do trabalho, sempre com ícone ou rótulo.
- **Assinatura: a linha de paradas** (`.ay-line`). Objetivos e progresso são paradas numa linha com marcador no ponto atual e terminal ao fim. O **sinal de risco** do cartão de aprovação (baixo, médio, alto) é a segunda aparição.
- **Anti-referências:** Slack escuro com acento terracota, vidro e blur, gradiente, balões de chat arredondados, sombra colorida, ícones de emoji.

## Colors

- **Papel (`paper`, `paper-surface`, `paper-sunk`)**: fundo, superfície e áreas rebaixadas do conteúdo. Frios, tingidos de azul (matiz ~250), nunca cinza puro nem creme.
- **Esmalte (`enamel`, `enamel-night`)**: lateral e só ela. Texto `enamel-ink` (contraste ≥ 10:1).
- **Cobalto (`cobalt`, `cobalt-night`)**: ação primária, link, seleção, anel de foco. Menos de 10% da tela.
- **Sinal (`signal`)**: amarelo-sinal. Marcador "aqui" e contador de não lidos. Texto sobre ele é sempre `#2a2100`.
- **Estado (`delivered`, `waiting`, `blocked`, `info`)**: único uso de verde, âmbar e vermelho. Nunca como decoração, nunca sem rótulo.
- **Linhas de time (`line-*`)**: seis cores de identidade de time, usadas como marcador (ponto ou trilho) ao lado do nome do time, nunca como fundo de região.
- Regras: texto secundário ≥ 4,5:1 (testado em `passo10.a11y.test.ts`); sem `#000` nem `#fff` puros em superfícies; sombras e bordas tingidas do azul.

## Typography

Uma família para tudo: **Atkinson Hyperlegible Next** (variável, self-host em `apps/web/public/fonts`), escolhida pela legibilidade para quem nunca usou o produto e por vir da tradição de sinalização. **Geist Mono** só para código, caminhos de diretório, comandos e números tabulares.

Escala fixa em rem, razão ~1,14: caption 12, label 13, body/mensagem 15, heading 17, title 20, display 26. Corpo de mensagem limitado a 68ch. Rótulos de seção da lateral em 12px, peso 650, sem caixa-alta espaçada e sem eyebrow. Para testar sem servidor: `VITE_FAKE=1 VITE_FAKE_DEMO=1 bunx vite` em `apps/web` (aprovação com diretório, motivo e risco; agente offline).

## Layout

Lateral 248px (64px recolhida com `[`), folha com conteúdo e painel direito 360px (560px ampliado). A janela nunca rola; cada região rola sozinha. Coluna de conversa 760px. Espaçamento base 4px (4/8/12/16/24/32/40/56); mais espaço acima de um título que abaixo. Responsivo é estrutural: até 767px a lateral vira gaveta e o painel vira tela cheia. Alvos de toque ≥ 36px (32px em listas densas).

## Elevation & Depth

Plano por padrão: **borda ou sombra, nunca as duas**. Repouso = borda de 1px (`--ay-line`). Só o que flutua (menu, paleta de comandos, toast, modal) usa sombra com deslocamento e desfoque, tingida de azul (`--ay-shadow-float`, `--ay-shadow-modal`). Sem vidro, sem blur decorativo, sem gradiente.

## Shapes

Controles 6px, painéis 10px, cartões 14px, etiquetas e contadores em pílula. Avatar de agente é quadrado arredondado (28%), avatar de pessoa é círculo: a forma distingue agente de pessoa sem texto.

## Motion

Movimento informa estado e nunca decora. Sem sequência de entrada de página.

| Token | Valor | Uso |
|---|---|---|
| `--ay-ease` / `--ay-ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` (expo-out) | entradas, painéis, hover |
| `--ay-ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` | marcador deslizando entre paradas |
| `--ay-dur-fast` | 100ms | hover, pressionar |
| `--ay-dur` | 160ms | troca de estado (cor, borda) |
| `--ay-dur-slow` | 240ms | marcador, cartão, lateral recolhendo |
| `--ay-dur-enter` | 240ms | mensagem nova, cartão novo |
| `--ay-dur-exit` | 160ms | saída (toast); curva `--ay-ease-in` |

Momento autoral único: o **marcador da linha** desliza até a parada atual quando o progresso muda e o sinal de risco "acende" uma vez ao aparecer. Sem overshoot nem quique. `prefers-reduced-motion: reduce` zera todas as durações e as animações (o estado continua legível pelo ícone e pelo rótulo). Sistema completo, medição e exceções em `docs/design/motion.md`.

## Components

- **Botão** (`.ay-btn`): primário cobalto chapado, secundário com borda, fantasma, perigo. 36px, raio 6, foco visível 2px cobalto com 2px de respiro. Estados: hover, active (escala 0,98), disabled, loading.
- **Item de navegação** (`.ay-it`): 36px, raio 6; ativo = fundo `--ay-rail-on` + marcador amarelo-sinal na esquerda do item inteiro (ponto, não barra lateral em caixa arredondada).
- **Mensagem** (`.ay-msg`): sem balão; avatar 40px, nome + hora, corpo em 15px. Mensagens consecutivas do mesmo autor agrupam.
- **Barra offline do agente** (`.ay-offbar`): faixa âmbar com ícone, texto "o computador do agente está desligado" e ação "Ver agente". Rótulo + ícone, não só cor.
- **Cartão de aprovação** (`.ay-appr`): borda cheia, cabeçalho com agente e ação pedida, `Diretório` em mono, `Motivo` em texto, **sinal de risco** (`.ay-risk` com `data-risk` baixo/médio/alto: ícone + rótulo + cor), ações Aprovar e Negar sempre visíveis.
- **Linha de paradas** (`.ay-line`): lista de paradas com marcador, parada atual com amarelo-sinal, terminal Entregue ou Impedimento ao fim.
- **Campo, aba, etiqueta, diálogo**: mesmos tokens; diálogo só quando a tarefa exige interrupção.

## Do's and Don'ts

**Faça**: uma ação primária por tela; estado sempre com ícone ou rótulo; PT-BR e EN-US em todo texto novo; foco visível; tokens `--ay-*` em vez de valores soltos.
**Não faça**: vidro, blur, gradiente (texto ou fundo), barra colorida só num lado de caixa arredondada, cartão dentro de cartão, balão de chat, caixa-alta com espaçamento largo como rótulo, vermelho/verde sem rótulo, animação de carga de página, mono como fantasia "técnica".

## Plano de migração das classes `.ay-*`

Mantemos o prefixo e os nomes `.ay-*` (testes e componentes dependem deles); o que muda é o conteúdo dos tokens e das regras. Ordem:

1. **Feito nesta rodada (GUI-35):** tokens novos (`packages/ui/src/styles/tokens.css`) com aliases legados sem vidro (`--ay-glass`, `--ay-blur`, `--ay-gradient-border`, `--ay-shadow-glass`, `--ay-glow` neutralizados); fonte; casca (`shell.css`: `.ay-app`, `.ay-sb`, `.ay-it`, `.ay-sec`, `.ay-chead`, `.ay-btn`, `.ay-sidepanel`); canal (`chat.css`: mensagens, compositor, barra offline); cartão de aprovação; aba Objetivos (`agent9.css`).
2. **Próximo:** `pages.css` (tarefas, times, agentes), `settings.css`, `routines.css`, `skills.css`, `connections.css`, `files.css`, `screen.css` (tela do agente): trocar valores soltos (`border-radius`, `box-shadow`, `backdrop-filter`, gradientes) por tokens e remover vidro. Conferir com `impeccable detect --json --changed`.
3. **Depois:** renomear os blocos legados (`.ay-glass*`, `.ay-gradient-border`) e remover os aliases legados quando `grep` não achar mais uso.
4. **Fim:** consolidar `.ay-line` e `.ay-risk` como componentes compartilhados em `apps/web/src/ui` (hoje vivem no CSS de objetivos e aprovação).
