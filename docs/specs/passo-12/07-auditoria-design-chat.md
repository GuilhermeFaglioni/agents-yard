# Passo 12 · Fatia 7 — Auditoria final de design e UX do chat (GUI-17)

## Objetivo

Rodar a auditoria final do chat depois do redesign "A Linha" (GUI-35) e corrigir, com teste, o que ela
achou. Escopo decidido no handoff: só as superfícies do chat (canal, mensagens, compositor, cartões de
aprovação, pergunta e falha de run, barra offline, estados vazio e de erro). Rotinas, configurações,
skills, conexões, arquivos e tela do agente seguem na GUI-35.

O relatório completo da skill `impeccable` (audit + polish), com notas e lista priorizada, está em
[`docs/design/auditoria-chat-gui-17.md`](../../design/auditoria-chat-gui-17.md).

## Decisões

- Correções no nível mais estreito: CSS do chat (`chat.css`, blocos do canal em `shell.css`) e os
  componentes do canal. Nenhum token global muda.
- Ícones: `lucide-react` (já é a biblioteca do projeto), sempre `aria-hidden`. O nome acessível do
  controle fica só com o texto traduzido.
- "Ver log" vira "Ver o que aconteceu" (PRODUCT.md: linguagem sem vocabulário técnico).
- Movimento: sem animação de entrada de página (DESIGN.md, "Não faça"). Só a mensagem mais nova entra
  com movimento, com o token `--ay-dur-enter`.
- Celular: alvo de 44 px nas ações do chat (o R7 do passo 2 já pedia isso para os cartões) e campos de
  texto com 16 px, para o Safari do iPhone não dar zoom ao focar.

## Requisitos

- R1 (cabeçalho no celular): o nome do canal encolhe com reticências e mostra o nome inteiro no `title`;
  até 767 px a pilha de avatares e a contagem de membros somem, para nada empurrar "Nova tarefa" e o
  botão do painel para fora da tela.
- R2 (ícones): as superfícies do chat não usam glifo Unicode nem emoji como ícone ("▾/▴" do cartão de
  aprovação, "⋯" do menu da mensagem, "🔕" da linha silenciosa, "＋" de "Nova tarefa", "↻" de "Tentar de
  novo", e "#", "✉", "⚠" dos estados vazio e de erro). O nome acessível dos botões não inclui o glifo.
- R3 (falha de run): se "Tentar de novo" ou "Ver o que aconteceu" falhar, o cartão mostra o erro num
  `role="alert"`. "Ver o que aconteceu" tem `aria-expanded`, fica desabilitado enquanto carrega e um
  segundo clique esconde os detalhes.
- R4 (menu da mensagem): ao abrir, o foco vai para o primeiro item; Escape fecha e devolve o foco ao
  botão; clicar fora fecha.
- R5 (movimento): `.ay-main` não anima na carga; só a última mensagem da coluna anima, com
  `--ay-dur-enter`.
- R6 (celular): até 767 px, botões dos cartões, ações da falha de run, "Ver agente" da barra offline,
  "Tentar de novo" de envio falho e "Enviar" do compositor têm 44 px de altura mínima; o campo do
  compositor e o campo de resposta do cartão de pergunta usam 16 px.
- R7 (microcopy): o erro de carga do canal fala em linguagem simples ("Confira sua internet e tente de
  novo." / "Check your internet connection and try again."). Chaves novas existem em PT-BR e EN-US.
- R8 (limpeza): o bloco de detalhe do cartão (`.ay-card-detail`) tem fundo rebaixado, distinto do
  cartão; a regra `.ay-error` duplicada em `chat.css` sai.

## Critérios de aceite

- A1 (R1): o `h2` do cabeçalho do canal tem `title` com o nome do canal; o CSS do celular dá ao `h2`
  `min-width: 0` e `text-overflow: ellipsis` e esconde `.ay-stack` e a contagem de membros.
- A2 (R2): o botão "Ver detalhes" do cartão de aprovação tem nome acessível igual ao texto traduzido,
  sem "▾"; o botão "Nova tarefa" do cabeçalho tem nome igual a `taskNew`; "Tentar de novo" do erro do
  canal tem nome igual a `retry`.
- A3 (R2): a linha silenciosa da tarefa e os estados vazio e de erro do canal não têm emoji nem glifo
  como texto ("🔕", "#", "✉", "⚠"); o ícone é um `svg` com `aria-hidden`.
- A4 (R3): quando a reexecução falha, aparece um alerta com `runRetryFailed`; quando o log falha,
  aparece um alerta com `runLogFailed`.
- A5 (R3): "Ver o que aconteceu" começa com `aria-expanded="false"`, vai a `true` ao mostrar os
  detalhes, e um segundo clique esconde a lista.
- A6 (R4): abrir o menu da mensagem põe o foco em "Criar tarefa"; Escape fecha e devolve o foco ao
  botão; um `mousedown` fora fecha o menu.
- A7 (R5): `.ay-main` não declara `animation`; `.ay-msg` não anima por padrão e
  `.ay-col > .ay-msg:last-of-type` anima com `var(--ay-dur-enter)`.
- A8 (R6): no bloco `@media (max-width: 767px)` do chat, os seletores das ações listadas em R6 têm
  `min-height: 44px` e o compositor e o campo de resposta têm `font-size: 1rem`.
- A9 (R7): `channelErrorBody`, `runLog`, `runLogHide`, `runRetryFailed` e `runLogFailed` existem nas
  duas línguas, sem valor vazio, e nenhum deles cita "servidor"/"server" nem "log".
- A10 (R8): `.ay-card-detail` usa `--ay-surface-2`; `chat.css` declara `.ay-error {` uma vez só.

## Seams

- Web: `apps/web/src/pages/ChannelPage.tsx` (cabeçalho, estados), `components/MessageList.tsx` (menu,
  falha de run, linha silenciosa), `components/ApprovalCard.tsx` ("Ver detalhes"), `chat.css` e
  `shell.css` (blocos do canal), `i18n/index.ts`.
- Testes em `apps/web/src/pages/passo12.auditoriaChat.test.tsx` (componentes) e
  `apps/web/src/chat.audit.css.test.ts` (CSS).

## Fora desta fatia

- Verificação visual renderizada (`impeccable shot`): o ambiente desta sessão não tem Chromium e o
  download foi bloqueado. A auditoria é de código; a próxima sessão com navegador deve conferir
  desktop 1440 e celular 390 no modo demo.
- Telas fora do chat (GUI-35).
