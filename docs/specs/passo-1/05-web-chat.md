# Fatia 05 — Web: chat mínimo

**Dono:** frontend (Claude Sonnet 5.5). **Depende de:** contratos §7–§8 (pode começar antes da fatia 04,
contra um mock), 06 (avatar). **Branch:** `passo-1/05-web-chat`.

## Objetivo
Um chat mínimo em `apps/web`, já com o design system aprovado: login, um canal, lista de mensagens ao
vivo, compositor com `@menção` e indicador de execução.

## Referências obrigatórias
`design/design-system.md`, `design/tokens.css`, `design/explorations/22-chat-desktop.html` e
`23-chat-mobile-pwa.html` (layout), `00-indice-telas.html`. Recriar em React + shadcn/ui + Tailwind v4;
não copiar o HTML de referência para dentro do app.

## Fora de escopo
Threads, DMs, tarefas, cartões de aprovação, ficha do agente, várias organizações (usa a primeira do `/api/me`).

## Requisitos
- **R1** `design/tokens.css` aplicado como tema global (escuro padrão, claro alternável, preferência
  salva com `localStorage` em try/catch). Fontes Onest e Geist Mono servidas localmente (pacotes
  `@fontsource`), não do Google Fonts.
- **R2** Login com e-mail e senha (Better Auth client); rotas autenticadas redirecionam para `/login`;
  sem link de cadastro.
- **R3** Layout: barra lateral com os canais (`GET …/channels`) e área do canal. No celular (< 768 px) a
  barra vira gaveta; superfícies opacas no celular e com `prefers-reduced-transparency` (regra do design system).
- **R4** Lista de mensagens: pessoa com balão, agente sem balão (design system), avatar do agente via
  componente da fatia 06, agrupamento de mensagens seguidas do mesmo autor, horário, rolagem fixa no fim
  quando o usuário já está no fim; carregar anteriores ao rolar para cima (`before`).
- **R5** Compositor: Enter envia, Shift+Enter quebra linha; `@` abre sugestão dos agentes do canal
  (`GET …/members`), navegável por teclado; rascunho preservado ao trocar de canal; envio que falha fica
  no compositor com "tentar de novo".
- **R6** Tempo real via `/api/ws`: `message.created` insere (sem duplicar a mensagem otimista do próprio
  usuário); `run.updated` e `run.delta` mostram, sob a mensagem-gatilho, o agente "executando" com o texto
  parcial ao vivo; ao `done` o texto parcial dá lugar à mensagem real; `failed` mostra o erro de forma
  legível (mapa de `errorCode` para texto em pt-BR e en-US) — esperar é estado, não mensagem.
- **R7** Reconexão do WebSocket com backoff e recarga das mensagens perdidas ao reconectar.
- **R8** Todos os textos em i18n (pt-BR padrão, en-US).
- **R9** Acessibilidade: navegação por teclado no compositor e na sugestão de menção, foco visível,
  `aria-live` para mensagens novas, contraste dos tokens, `prefers-reduced-motion`.

## Seams
- Uma camada `api` (fetch) e uma `realtime` (WS) com interface pequena; testes usam implementações falsas.
- Lógica pura testável sem DOM: agrupamento de mensagens, parser de menções no compositor, redutor do
  estado do canal (mensagens + execuções + deltas).

## Critérios de aceite
- **A1** Redutor: `message.created` de uma mensagem já presente (otimista) não duplica.
- **A2** Redutor: sequência `run.updated(running)` → `run.delta`×N → `message.created` (do agente) →
  `run.updated(done)` termina com uma única mensagem do agente e nenhum indicador ativo.
- **A3** Redutor: `run.updated(failed, errorCode)` deixa o indicador em estado de erro com o texto mapeado.
- **A4** Agrupamento: mensagens do mesmo autor em até 5 min agrupam; mudança de autor quebra o grupo.
- **A5** Menção: digitar `@ya` sugere `yardie`; Enter na sugestão insere `@yardie `; Enter fora da
  sugestão envia.
- **A6** Rotas protegidas sem sessão redirecionam para `/login`.
- **A7** `bun run build` gera a PWA sem erros e sem fontes externas.
- **A8** Revisão visual: o orquestrador abre a tela e compara com `22-chat-desktop.html` e `23-chat-mobile-pwa.html`
  (relatar com capturas).

## Verificação
`bun test` do web, `bun run typecheck`, `bun run lint`, `bun run build`.
