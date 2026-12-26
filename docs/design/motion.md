# Sistema de motion

Fonte: `DESIGN.md` §Motion. Spec: `docs/specs/passo-12/08-sistema-de-motion.md` (GUI-23).
Tokens em `packages/ui/src/styles/tokens.css`. Testes: `apps/web/src/motion.css.test.ts` e
`apps/web/src/ui/toastMotion.test.tsx`.

Movimento informa estado e nunca decora. Entradas em expo-out, saídas em expo-in, sem quique nem
overshoot. Nenhuma animação de ação frequente passa de 300 ms.

## Tokens

| Token                         | Valor                            | Uso                                                                           |
| ----------------------------- | -------------------------------- | ----------------------------------------------------------------------------- |
| `--ay-ease` / `--ay-ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)`  | entradas, hover, painéis                                                      |
| `--ay-ease-in`                | `cubic-bezier(0.7, 0, 0.84, 0)`  | saídas (toast)                                                                |
| `--ay-ease-in-out`            | `cubic-bezier(0.65, 0, 0.35, 1)` | movimento contínuo (marcador entre paradas)                                   |
| `--ay-dur-fast`               | 100 ms                           | hover, pressionar (`.ay-btn:active`, `.ay-icon-btn:active`)                   |
| `--ay-dur`                    | 160 ms                           | troca de estado (cor, borda), caixa de seleção, interruptor do chat, sugestão |
| `--ay-dur-slow`               | 240 ms                           | marcador, cartão, modal, toast entrando, barra de progresso, aba deslizante   |
| `--ay-dur-enter`              | 240 ms                           | mensagem nova, cartão de tarefa ou de agente, atividade do agente             |
| `--ay-dur-exit`               | 160 ms                           | toast saindo (igual a `TOAST_EXIT_MS` em `Toast.tsx`)                         |
| `--ay-dur-page`               | 240 ms                           | corpo do painel e telas de configuração                                       |
| `--ay-dur-panel`              | 280 ms                           | painel lateral abrindo e fechando                                             |
| `--ay-dur-rail`               | 240 ms                           | barra lateral recolhendo                                                      |

Regra: todo `transition` e toda animação finita usam esses tokens (o teste A2 falha com duração literal).
`transition: all` é proibido (A3): liste as propriedades.

## Onde o movimento aparece

- **Telas e painéis**: o painel lateral desliza 24 px com opacidade (`--ay-dur-panel`); o corpo do painel
  e as telas de configuração entram com `ay-page-in`. A área principal não anima ao trocar de canal.
- **Mensagens**: só a última mensagem do canal entra (`.ay-col > .ay-msg:last-of-type`); o histórico
  aparece parado na carga.
- **Cartões**: cartões de tarefa e de agente sobem 8 px ao entrar; a partir do 13º item da lista não
  animam. Hover levanta 1 a 2 px.
- **Modais**: fundo em `ay-fade`, caixa em `ay-modal-in` (`--ay-dur-slow`).
- **Toasts**: entram subindo 8 px (`--ay-dur-slow`) e saem descendo 4 px com opacidade
  (`--ay-dur-exit`, `--ay-ease-in`). A saída começa `TOAST_EXIT_MS` antes do fim, então o toast continua
  visível 5 s no total. Fechar pelo ✕ ou pela ação remove na hora.
- **Microinterações**: botão afunda 1 px e escala 0,98 ao pressionar; caixa de seleção e opção marcadas
  dão um aperto de 0,8 para 1 (`ay-check`); interruptor desliza o botão; a barra de progresso
  (`.ay-bar i`) enche ao montar e acompanha a mudança de valor com transição de largura.

## Movimento reduzido

`prefers-reduced-motion: reduce` zera todos os `--ay-dur-*` e aplica, em todo elemento,
`animation-duration: 0.01ms`, `animation-iteration-count: 1` e `transition-duration: 0.01ms`
(`tokens.css`). `shell.css` ainda corta animações e transições por completo. O estado continua legível
pelo ícone e pelo rótulo.

## Exceções

Laços `infinite` são indicadores de estado e podem usar duração literal: girar (`ay-spin`), pulsar
(`ay-pulse`, `ay-deskbar-pulse`), brilho de carregamento (`ay-shimmer`, `ay-set-shimmer`), pontos de
"digitando" (`ay-dot`) e o avatar vivo (`avatar.css`). Com movimento reduzido eles param na primeira volta.

## Medição

Listas longas foram medidas contando quantos itens animam ao montar, com o CSS real resolvido pelo
happy-dom (`cd apps/web && bun scripts/measure-motion.ts 500`):

| Lista                             | Antes (base) | Depois |
| --------------------------------- | ------------ | ------ |
| 50 mensagens no canal             | 50           | 1      |
| 500 mensagens no canal            | 500          | 1      |
| 50 cartões de tarefa numa coluna  | 50           | 12     |
| 500 cartões de tarefa numa coluna | 500          | 12     |

Todas as animações de entrada mexem só em `opacity` e `transform` (camada de composição). A barra de
progresso anima `width`, mas é um elemento pequeno por cartão. Quadros por segundo em navegador real não
foram medidos: o Chromium não baixa neste ambiente.

## Divergências do design anterior

- `--ay-dur-enter` caiu de 320 ms para 240 ms (DESIGN.md citava 320 ms; o critério da GUI-23 é ≤ 300 ms).
- Novos tokens `--ay-dur-exit` (160 ms) e `--ay-ease-in`.
- Durações soltas trocadas por tokens: toast 400 → 240 ms, modal 300 → 240 ms, cartão de agente
  400 → 240 ms, cartão de tarefa e mensagem 350 → 240 ms, barra de progresso 800 → 240 ms, sacudida do
  login 400 → 240 ms, aba deslizante 280 → 240 ms, opacidade do painel 250 → 240 ms, interruptor
  250 → 240 ms (configurações) e 150 → 160 ms (chat).
- A área principal deixou de animar ao trocar de canal (DESIGN.md já dizia "sem sequência de entrada
  de página"; mesma mudança do PR da GUI-17).
- Modais ainda não têm saída animada: o `onClose` dos chamadores desmonta o modal na hora, e mudar isso
  exige revisar cada modal. Fica para uma fatia futura.
