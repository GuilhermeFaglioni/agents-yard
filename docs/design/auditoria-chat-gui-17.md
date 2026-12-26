# Auditoria de design e UX do chat (GUI-17, 17/12/2026)

Skill: `impeccable` 4.13.7 do repositório (`audit` e depois `polish`). Alvo: superfícies do chat em
`apps/web` (canal, mensagens, compositor, cartões de aprovação, pergunta e falha de run, barra offline,
estados vazio, carregando e erro). Modo da superfície: Operate. Base: `claude/eager-tesla-ab5qmm`
(43d6eb9).

**Como foi feita.** Auditoria de código: leitura dos componentes e do CSS, `impeccable detect --json`
nos arquivos do chat, e cálculo de contraste dos pares de tokens usados no chat nos dois temas. A
checagem renderizada (`impeccable shot`, desktop e celular) não rodou: este ambiente não tem Chromium e
o download foi bloqueado. Fica para a próxima sessão com navegador.

## Nota de saúde (antes das correções)

| #         | Dimensão       | Nota      | Achado principal                                                                                 |
| --------- | -------------- | --------- | ------------------------------------------------------------------------------------------------ |
| 1         | Acessibilidade | 3         | Glifos lidos pelo leitor de tela nos nomes dos botões; menu da mensagem sem gestão de foco       |
| 2         | Desempenho     | 3         | Toda mensagem anima ao carregar o canal (custo e ruído na carga)                                 |
| 3         | Tema           | 3         | Tokens em quase tudo; alguns tamanhos de fonte soltos (24px, 40px)                               |
| 4         | Responsivo     | 2         | Cabeçalho do canal estoura no celular; zoom do iPhone ao focar o compositor; alvos de 30 a 36 px |
| 5         | Integridade    | 3         | Emoji e glifos como ícone, animação de entrada de página contra o DESIGN.md                      |
| **Total** |                | **14/20** | **Bom** (atacar responsivo e integridade)                                                        |

**Veredito de integridade: passa.** O chat expressa o mundo "A Linha" de forma coerente (esmalte na
lateral, papel no conteúdo, sinal de risco com ícone + rótulo + cor, sem vidro nem gradiente). Os
desvios são pontuais: ícones improvisados com caracteres e movimento de carga que o próprio DESIGN.md
proíbe. O detector achou só 3 avisos (tamanhos fora da escala), nenhum no fluxo principal.

## Achados por prioridade

### P1 (importante, corrigir antes de lançar)

1. **Cabeçalho do canal estoura no celular.** `ChannelPage.tsx` (cabeçalho) e `shell.css` (`.ay-chead`
   no bloco ≤ 767 px). O `h2` não encolhe; nome longo + pilha de avatares + contagem + "Nova tarefa" +
   botão do painel passam da largura de 390 px e empurram ações para fora. Já anotado no handoff da
   GUI-35. Correção: `h2` com `min-width: 0` e reticências (nome inteiro no `title`), pilha e contagem
   escondidas no celular. _Comando: adapt._
2. **Zoom do iPhone ao focar o compositor.** `chat.css` (`.ay-comp textarea`, `.ay-card-input`) herdam
   15 px; o Safari do iOS dá zoom em campo com menos de 16 px, o que desloca a tela da PWA a cada
   mensagem. Correção: 16 px no celular. _Comando: adapt._
3. **Falha de run sem retorno de erro.** `MessageList.tsx` (`RunFailureActions`). Se "Tentar de novo"
   ou "Ver log" falhar, nada aparece (promessa rejeitada sem tratamento). Também não há estado de
   carregando nem como esconder o log. Correção: alerta com motivo, `aria-expanded`, botão desabilitado
   enquanto carrega, segundo clique esconde. _Comando: harden._

### P2 (menor, há contorno)

4. **Emoji e glifos como ícone.** "🔕" na linha silenciosa, "⋯" no menu, "▾/▴" em "Ver detalhes", "＋" em
   "Nova tarefa", "↻" em "Tentar de novo", "#", "✉", "⚠" nos estados vazio e de erro. Contra o DESIGN.md
   ("ícones de emoji" é anti-referência) e o leitor de tela lê o caractere junto do nome ("Ver detalhes
   triângulo preto para baixo"). Correção: ícones `lucide-react` com `aria-hidden`. _Comando: polish._
5. **Menu da mensagem sem gestão de foco.** `role="menu"` abre sem mover o foco, Escape não devolve o
   foco ao botão, clicar fora não fecha. Correção: foco no primeiro item, retorno ao botão, fecha ao
   clicar fora. _Comando: harden._
6. **Animação de carga.** `.ay-main` entra com `ay-page-in` e cada `.ay-msg` anima 350 ms ao montar, então
   abrir um canal com 50 mensagens dispara 50 animações. O DESIGN.md diz "sem sequência de entrada de
   página" e reserva `--ay-dur-enter` para mensagem nova. Correção: tirar a animação da página; só a
   última mensagem anima, com o token. _Comando: animate._
7. **Alvos de toque.** No celular, botões dos cartões (36 px), ações da falha de run (32 px), "Ver agente"
   (30 px) e "Tentar de novo" de envio falho (texto) ficam abaixo dos 44 px que o R7 do passo 2 pede.
   Passam o mínimo do WCAG 2.5.8 (24 px), então é P2. Correção: 44 px no celular. _Comando: adapt._

### P3 (acabamento)

8. **Microcopy técnica.** "Ver log" e "Verifique sua conexão com o servidor." usam vocabulário técnico;
   o PRODUCT.md pede linguagem para quem nunca usou agentes. Correção: "Ver o que aconteceu" e "Confira
   sua internet e tente de novo." (e EN-US). _Comando: clarify._
9. **Detalhe do cartão sem contraste de superfície.** `.ay-card-detail` usa o mesmo fundo do cartão,
   então o bloco de comando some dentro dele. Correção: `--ay-surface-2`. Regra `.ay-error` duplicada em
   `chat.css`. _Comando: polish._

## Padrões

- Ícones com caractere aparecem também fora do chat (skills, conexões, tarefas); ficam para a GUI-35.
- Alvos de toque variam por arquivo (28, 30, 32, 36 px); um token de alvo no celular resolveria de vez,
  mas mexe em todas as telas, então ficou fora desta fatia.

## O que está bom

- Contraste: todos os pares do chat passam AA nos dois temas (texto sutil 5,6:1 no claro e 6,8:1 no
  escuro; sinal de risco 4,8 a 7,0:1 sobre o fundo suave; botão primário 6,25:1 no claro com texto
  escuro no tema escuro).
- Estado sempre com ícone ou rótulo (risco, falha, offline); `role="alert"` nos erros, `role="log"` na
  conversa, `aria-live` desligado durante o streaming.
- Compositor como combobox acessível com lista de menções navegável por teclado.
- `prefers-reduced-motion` e `prefers-reduced-transparency` tratados.
- Estados vazio, carregando (esqueleto) e erro existem e têm ação.

## Ações (em ordem)

1. [P1] adapt: cabeçalho do canal e campos de 16 px no celular.
2. [P1] harden: retorno de erro e estados da falha de run.
3. [P2] polish: ícones `lucide-react` no lugar de glifos.
4. [P2] harden: foco do menu da mensagem.
5. [P2] animate: só a mensagem nova anima.
6. [P2] adapt: alvos de 44 px no celular.
7. [P3] clarify e polish: microcopy e superfície do detalhe.

Todas as ações acima foram aplicadas nesta fatia, com teste (spec `docs/specs/passo-12/07-auditoria-design-chat.md`).
Nota esperada depois das correções: 17/20 (acessibilidade 4, responsivo 3, integridade 4), a confirmar
com a checagem renderizada.
