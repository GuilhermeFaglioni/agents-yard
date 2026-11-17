# Fatia 05 — Web: chat mínimo

**Dono:** frontend (Claude Sonnet 5.5). **Depende de:** contratos §7–§8 (começa contra fakes, antes da
fatia 04), 06 (avatar e tokens em `packages/ui`). **Branch:** `passo-1-05-web-chat`.

## Objetivo
Um chat mínimo em `apps/web`, já com o design system aprovado: login, um canal, lista de mensagens ao
vivo, compositor com `@menção` e indicador de execução.

## Referências obrigatórias
`design/design-system.md`, `design/explorations/22-chat-desktop.html` e `23-chat-mobile-pwa.html`
(layout), `00-indice-telas.html`. Tokens e fontes vêm de `@agents-yard/ui/styles.css` (fatia 06).
Recriar em React + shadcn/ui + Tailwind v4; não copiar o HTML de referência para dentro do app.

## Fora de escopo
Threads, DMs, tarefas, cartões de aprovação, ficha do agente, várias organizações (usa a primeira do `/api/me`).

## Requisitos
- **R1** Tema: importa `@agents-yard/ui/styles.css`; escuro padrão, claro alternável, preferência em
  `localStorage` com try/catch. Nenhuma fonte ou CSS externo.
- **R2** Login com e-mail e senha (cliente do Better Auth): erro de credencial mostrado no formulário;
  após login, vai para o primeiro canal da primeira org; rotas autenticadas sem sessão vão para `/login`;
  sem link de cadastro.
- **R3** Layout: barra lateral com os canais e área do canal. Abaixo de 768 px a barra vira gaveta;
  superfícies opacas no celular e com `prefers-reduced-transparency`.
- **R4** Mensagens: pessoa com balão, agente sem balão, avatar do agente com `<AgentAvatar>` (fatia 06),
  pessoa com círculo e inicial; agrupamento de mensagens seguidas do mesmo autor (até 5 min); horário;
  fica no fim se o usuário já estava no fim; carrega anteriores ao rolar para cima (`before`).
- **R5** Compositor: Enter envia, Shift+Enter quebra linha; `@` sugere os agentes do canal, navegável por
  teclado; rascunho por canal preservado ao trocar; cada envio leva um `clientId` (UUID) e aparece na hora
  como otimista; falha deixa a mensagem marcada com "tentar de novo" (mesmo `clientId`).
- **R6** Tempo real via `/api/ws`: `message.created` substitui a otimista com o mesmo `clientId` (ou
  insere, sem duplicar, venha antes ou depois da resposta do POST); `run.updated` e `run.delta` mostram,
  logo abaixo da mensagem-gatilho (`triggerMessageId`), o agente com o estado e o texto parcial ao vivo;
  `done` dá lugar à mensagem real; `failed` mostra o erro legível (mapa de `RunErrorCode`, incluindo
  `stale`, em pt-BR e en-US). Esperar é estado, não mensagem.
- **R7** Mapa `RunDTO.status` → `AgentState` do avatar: `queued` → `idle` com rótulo "na fila";
  `running` sem delta → `running`; `running` com delta chegando → `typing`; `done` → `done` (por 3 s);
  `failed` → `blocked`; `canceled` → `paused`.
- **R8** Reconexão do WebSocket com backoff; ao reconectar, recarrega a página atual de mensagens e `runs`.
- **R9** Textos em i18n (pt-BR padrão, en-US).
- **R10** Acessibilidade: teclado no compositor e na sugestão, foco visível, `aria-live` para mensagens
  novas, `prefers-reduced-motion`.

## Seams
- Camadas `api` (fetch) e `realtime` (WS) com interface pequena; testes usam fakes.
- Lógica pura sem DOM: redutor do estado do canal (mensagens + otimistas + execuções + deltas),
  agrupamento, parser de menção do compositor, mapa de estado do avatar.

## Critérios de aceite (automatizados)
- **A1** Redutor: otimista + `message.created` com o mesmo `clientId` (em qualquer ordem em relação à
  resposta do POST) → uma mensagem só.
- **A2** Redutor: `run.updated(running)` → `run.delta`×N → `message.created` (do agente) →
  `run.updated(done)` → uma mensagem do agente e nenhum indicador ativo (após o tempo de `done`).
- **A3** Redutor: `run.updated(failed, 'stale')` → indicador em erro com o texto mapeado.
- **A4** Agrupamento: mesmo autor em até 5 min agrupa; outro autor ou intervalo maior quebra.
- **A5** Menção: `@ya` sugere `yardie`; Enter na sugestão insere `@yardie `; Enter fora da sugestão envia.
- **A6** Mapa de estado (R7) para cada status.
- **A7** Rotas protegidas sem sessão redirecionam para `/login`.
- **A8** `bun run build` gera a PWA sem erros e o bundle não referencia `fonts.googleapis.com`.

## Verificação do orquestrador (manual, pós-fatia)
- **M1** Abrir as telas (desktop e 390 px) e comparar com `22-chat-desktop.html` e `23-chat-mobile-pwa.html`, com capturas.

## Verificação
Testes do web, `bun run typecheck`, `bun run lint`, `bun run build`.
