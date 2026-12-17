# Passo 12 · 08 — Sistema de motion (GUI-23)

Issue: GUI-23 (Linear). Fonte do design: `DESIGN.md` §Motion ("movimento informa estado e nunca decora").

## Contexto

Os tokens de movimento existem (`packages/ui/src/styles/tokens.css`), mas boa parte do CSS ainda usa
durações soltas (350 ms, 400 ms, 800 ms), a mensagem nova entra em 320 ms, o toast some sem saída, a
barra de progresso não anima quando o valor muda e todo cartão de uma lista longa anima ao montar.
O `prefers-reduced-motion` zera os tokens, mas não as transições escritas com valor solto.

## Requisitos

- R1. Um conjunto único de tokens de duração e curva, documentado em `docs/design/motion.md`.
- R2. Ações frequentes (hover, pressionar, troca de estado, mensagem, cartão, painel, toast, modal)
  não passam de 300 ms.
- R3. Toda animação finita e toda transição usam os tokens; laços infinitos são só indicadores de
  estado (girar, pulsar, brilho de carregamento, avatar) e ficam documentados como exceção.
- R4. `prefers-reduced-motion: reduce` deixa toda animação e toda transição instantâneas.
- R5. Listas longas não animam centenas de itens ao montar.
- R6. Toast entra e sai; o tempo total visível continua 5 s.
- R7. Microinterações: barra de progresso acompanha a mudança de valor; caixa de seleção confirma a
  marcação; interruptor usa os tokens.
- R8. Divergências do design atual ficam registradas em `docs/design/motion.md`.

## Critérios de aceite

- A1. `tokens.css` define `--ay-dur-fast`, `--ay-dur`, `--ay-dur-slow`, `--ay-dur-enter`, `--ay-dur-exit`,
  `--ay-dur-page`, `--ay-dur-panel` e `--ay-dur-rail`, todos ≤ 300 ms, e as curvas `--ay-ease`,
  `--ay-ease-out`, `--ay-ease-in` e `--ay-ease-in-out`.
- A2. Nos CSS de `apps/web/src` e `packages/ui/src/styles`, nenhuma `transition` nem animação finita usa
  duração literal (ms ou s); laços `infinite` são a única exceção.
- A3. Nenhuma `transition: all`.
- A4. No bloco `prefers-reduced-motion: reduce` de `tokens.css`, todos os `--ay-dur-*` valem 0 e há regra
  global que zera `animation-duration` e `transition-duration`.
- A5. Lista longa: só a última mensagem do canal anima ao entrar; cartões de tarefa e de agente a partir
  do 13º item não animam ao montar.
- A6. Toast: `TOAST_EXIT_MS` (≤ 300 ms) antes de vencer o tempo, ganha a classe `leaving` (animação de
  saída) e continua no DOM; sai do DOM exatamente em `duration`, como hoje. A dispensa manual segue
  imediata: a resposta ao clique vem antes do movimento.
- A7. `.ay-bar i` transiciona a largura com token quando o progresso muda; a entrada inicial usa token.
- A8. Caixa de seleção marcada (`.ay-chk input:checked`, `.ay-rd input:checked`) tem microinteração com
  token; `.ay-switch::after` usa token.
- A9. `docs/design/motion.md` existe com tabela de tokens, uso, exceções, medição de listas longas e
  divergências.

## Fora desta fatia

- Saída animada de modais: o fechamento é síncrono nos chamadores (o `onClose` desmonta o modal);
  mudar isso exige revisar todos os modais. Registrado como divergência.
- Medição de quadros por segundo em navegador real: o Chromium não baixa neste ambiente.
