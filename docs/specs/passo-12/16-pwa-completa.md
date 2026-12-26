# Passo 12 · Fatia 16 — PWA completa: instalável, offline e notificações push (GUI-32)

## Objetivo

O celular é PWA (sem app nativo). A fatia garante: (1) instalação com manifest e ícones completos;
(2) abertura sem rede com o shell e os dados recentes; (3) notificações push self-host (VAPID) para o que
importa — pedido de aprovação, impedimento escalado e entrega concluída — com controle por dispositivo do
que notifica; (4) tocar na notificação abre a tela certa.

## Decisões (autonomia delegada pelo dono)

- **Service worker próprio** (`injectManifest` do `vite-plugin-pwa`, `src/sw.ts`), sem Workbox em tempo de
  execução: a lógica fica em funções puras em `src/sw/` testadas com `bun test` e objetos falsos de
  `self`/`caches`/`clients`. Nenhum pacote novo na web.
- **Web Push com `node:crypto`** (sem o pacote `web-push`): ECDH P-256 + HKDF + AES-128-GCM (RFC 8291,
  `aes128gcm`, RFC 8188) e JWT ES256 do VAPID (RFC 8292). O teste usa o vetor do Apêndice A da RFC 8291.
- **Serviço externo**: nenhum obrigatório além do push service do próprio navegador (FCM no Chrome, Mozilla
  autopush, WNS, Apple). Isso é inevitável no Web Push; o conteúdo vai cifrado ponta a ponta.
- **Sem VAPID configurado** (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`), o push fica desligado:
  `GET /api/push/config` diz `enabled: false`, as rotas de inscrição respondem 503 `push_disabled`, o
  despachante não assina eventos e Configurações explica. Configuração parcial ou inválida = desligado com
  aviso no log (nunca derruba o servidor). Script `bun run push:vapid` (em `apps/server`) gera as chaves.
- **Anti-SSRF**: o servidor só envia para endpoints `https` em hosts de push conhecidos
  (`fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.notify.windows.com`, `*.push.apple.com`) mais os
  de `PUSH_EXTRA_HOSTS` (lista separada por vírgula, para autopush próprio). Sem porta, usuário ou IP.
- **Preferências por dispositivo** (cada inscrição): aprovação, impedimento, entrega e "mostrar detalhes"
  (sem detalhes, a notificação diz só o tipo, sem título de tarefa nem nome de agente). Padrão: tudo ligado.
- **Quem recebe** (sempre um subconjunto de quem pode ver/decidir o item; reaproveita as regras do gateway):
  - aprovação pendente: `decider_scope = owner` → donos; `add_rule` → membros do canal; demais → autor
    humano da mensagem que disparou a run, criador e responsável (pessoa) da tarefa; se ninguém sobrar,
    os donos (que sempre podem decidir).
  - impedimento: pergunta pendente → `asked_member_id` (se ainda pode responder: membro do canal ou vê a
    tarefa); notificação `task_blocked` já existente → o membro dela (se vê a tarefa).
  - entrega: notificação `task_done` já existente → o membro dela (criador da tarefa), se vê a tarefa.
- **Uma vez por item**: tabela `push_dispatches` (chave `approval:<id>`, `question:<id>`,
  `task_done:<taskId>:<memberId>:<minuto>`…) com `insert … on conflict do nothing` evita repetição (eventos
  republicados, várias instâncias do servidor). Além disso a notificação usa `tag` por item.
- **Destino do toque**: aprovação → canal (`/channels/:id`), senão a tarefa (`/tasks?task=`), senão `/`;
  impedimento → tarefa, senão canal; entrega → tarefa. "Meu dia" (PR #13) não está nesta base.
- **Offline**: o SW guarda o shell (precache) e responde navegação com `index.html` em cache (exceto `/api` e
  `/hooks`). GETs de dados recentes (lista fechada: `/api/me`, canais e mensagens, membros, agentes, times,
  tarefas, rotinas, objetivos) usam **NetworkFirst** no cache `ay-api-v1` (até 200 entradas, só 200 com
  JSON); `/api/auth/*`, arquivos e tela nunca entram. A web usa `networkMode: 'offlineFirst'` no TanStack
  Query para disparar a primeira busca mesmo sem rede (o SW responde do cache).
- **Sessão sem rede**: respostas de autenticação nunca são guardadas. A web lembra só `{id, name, email}` do
  último usuário (`localStorage`, chave `ay-offline-user`); se `getSession` falha **por rede** (navegador
  offline ou erro sem status), usa o lembrado; sessão nula (saiu/expirou) ou usuário diferente apaga o cache
  `ay-api-v1` e o lembrado. Não há botão "Sair" no produto hoje; quando existir, chama a mesma limpeza.
- **Lighthouse**: a categoria PWA foi removida do Lighthouse 12 e não há Chromium aqui. A auditoria fica
  estática no build (`scripts/check-dist.ts`), cobrindo os requisitos de instalação do Chrome (manifest com
  `name`/`short_name`, `start_url`, `display`, ícones 192 e 512 PNG + maskable, `id`, `scope`, cores, link no
  HTML, SW com `fetch`). Lighthouse real não foi executado.

## Fora de escopo

Notificação de DM e de prazos (`task_due`/`task_overdue`), lembrete por e-mail, horário de silêncio,
agrupar várias notificações, aprovar direto pela notificação (ações), badge numérico do ícone, screenshots
no manifest (sem navegador para capturar), botão "Sair", fila de envio com retentativa (falha de rede no
envio é registrada e descartada), sincronizar mutações feitas offline.

## Requisitos

- R1 (web, instalação): manifest com `id: '/'`, `name`, `short_name`, `description`, `lang`, `start_url: '/'`,
  `scope: '/'`, `display: 'standalone'`, `theme_color`/`background_color` = `--ay-bg` claro (`#f4f7fb`),
  ícones `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (purpose `maskable`). O `icon.svg` saiu com a logo
  nova (passo 15 · 03).
  `index.html` com `apple-touch-icon` 180, `theme-color` claro/escuro, `apple-mobile-web-app-*`, descrição.
- R2 (web, build): `checkDist` reprova o build se faltar manifest, link no HTML, campo obrigatório, ícone
  PNG com o tamanho declarado (lido do cabeçalho PNG), ícone maskable, ou se o `sw.js` não tiver os
  handlers `fetch`, `push` e `notificationclick`.
- R3 (SW, cache): install guarda o precache (`self.__WB_MANIFEST`) num cache versionado e ativa já
  (`skipWaiting`); activate apaga caches `ay-shell-*` antigos e assume os clientes. `routeFor` decide:
  navegação → shell; asset do precache → cache primeiro; GET da lista de dados → NetworkFirst; resto → rede.
- R4 (SW, NetworkFirst): resposta 200 JSON entra no cache; erro de rede devolve o cache (ou 503 JSON
  `offline`); 4xx/5xx não entram; `/api/auth/*` nunca; poda para 200 entradas.
- R5 (web, offline): sessão sem rede e limpeza conforme Decisões; `QueryClient` com `offlineFirst`; faixa
  "Sem conexão: mostrando os dados salvos" (`role="status"`) quando o navegador está offline.
- R6 (db): migração **0047_push_subscriptions**: `push_subscriptions` (`id`, `org_id`, `member_id` → members
  on delete cascade, `endpoint` único, `p256dh`, `auth`, `locale` `pt-BR|en-US`, `notify_approval`,
  `notify_blocked`, `notify_done`, `show_preview` (padrão true), `created_at`, `updated_at`) e
  `push_dispatches` (`key` pk, `created_at`). Journal à mão (idx 45, `when` 1797600000000), sem snapshot.
- R7 (servidor, VAPID): `generateVapidKeys`, `parseVapidConfig` (completo e válido → chaves; parcial ou
  inválido → desligado com motivo), `vapidAuthorization` (`vapid t=<jwt>, k=<pub>`, `aud` = origem do
  endpoint, `exp` ≤ 12 h, `sub`), `encryptPayload` (RFC 8291) e `sendPush` (TTL, `Urgency: high`, `Topic`;
  404/410 → `gone`).
- R8 (servidor, rotas): `GET /api/push/config` → `{ enabled, publicKey }`;
  `PUT /api/orgs/:orgId/push/subscription` (cria ou atualiza pelo endpoint; endpoint de outro membro passa a
  ser deste), `GET …/push/subscription?endpoint=` (404 se não for deste membro),
  `DELETE …/push/subscription` (`{ endpoint }`, idempotente), `POST …/push/test` (`{ endpoint }`, envia uma
  notificação de teste para este dispositivo). 403 `not_member`; 400 `invalid_subscription` /
  `invalid_endpoint`; 503 `push_disabled`.
- R9 (servidor, envio): despachante assina o barramento (só com VAPID) e, para `approval.updated` pendente,
  `question.updated` pendente e `notification` `task_blocked`/`task_done`, resolve quem recebe (Decisões),
  filtra pelas preferências do dispositivo, monta o payload e envia; `gone` apaga a inscrição; outras
  falhas só vão ao log. Uma vez por item.
- R10 (payload): `{ v: 1, kind: 'approval'|'blocked'|'done'|'test', tag, url, locale, agent?, title? }`;
  `agent`/`title` só com `show_preview`, cortados em 80 caracteres; `url` é caminho relativo.
- R11 (SW, push): monta a notificação no idioma do payload (textos de `i18n/passo12pwa.ts`), com ícone,
  `badge`, `tag` e `data.url`; payload inválido vira uma notificação genérica do app.
- R12 (SW, toque): fecha a notificação; foca a janela do app já aberta (prefere a focada, depois a
  visível) e navega até a URL; sem janela, abre uma nova. URL de outra origem vira `/`.
- R13 (web, Configurações → Notificações): aba no grupo Pessoal. Estados: navegador sem suporte (com dica
  de instalar na Tela de Início no iPhone), push desligado no servidor, permissão negada; interruptor
  "Receber neste dispositivo"; interruptores por tipo e "Mostrar detalhes"; "Enviar teste"; linha "Instalar
  o app" quando o navegador oferece (`beforeinstallprompt`). Textos PT-BR e EN-US em
  `i18n/passo12pwa.ts`; CSS só com tokens `--ay-*`.

## Contratos

```ts
// Web ↔ servidor
type PushConfig = { enabled: boolean; publicKey: string | null };
type PushPrefs = {
  approval: boolean;
  blocked: boolean;
  done: boolean;
  preview: boolean;
};
// PUT /api/orgs/:orgId/push/subscription
type PushSubscribeBody = {
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } };
  locale: 'pt-BR' | 'en-US';
  prefs?: Partial<PushPrefs>;
};
// resposta de PUT e GET: { subscription: { endpoint: string; locale: string; prefs: PushPrefs } }
// Payload cifrado enviado ao navegador
type PushPayload = {
  v: 1;
  kind: 'approval' | 'blocked' | 'done' | 'test';
  tag: string;
  url: string;
  locale: 'pt-BR' | 'en-US';
  agent?: string;
  title?: string;
};
```

## Casos de borda

- `p256dh` precisa decodificar para 65 bytes com `0x04`; `auth` para 16 bytes; endpoint ≤ 2048 caracteres.
- Mesmo endpoint de volta com outro membro (troca de conta no aparelho): a linha passa ao novo membro e às
  preferências enviadas (ou ao padrão).
- Aprovação decidida antes do envio: o despachante relê o status e não envia se não estiver pendente.
- Membro que saiu da org: sem linha em `members`, nada é enviado (FK em cascata apaga a inscrição).
- Push service fora do ar: registra no log e segue (sem retentativa nesta fatia).

## Critérios de aceite

- A1 (R1): o manifest exportado por `src/pwa/manifest.ts` tem todos os campos de R1; os PNG em `public/`
  têm as dimensões declaradas; `index.html` traz o link do manifest (via plugin) e as metas de R1.
- A2 (R2): `checkDist` aceita um dist completo e reprova cada falta de R2 (um caso por item).
- A3 (R3): `routeFor` classifica navegação, `/api`/`/hooks` não-navegação, asset, dado recente, `/api/auth`
  e arquivos; install guarda o precache e chama `skipWaiting`; activate apaga caches antigos e chama `claim`.
- A4 (R4): NetworkFirst guarda 200 JSON, devolve o cache sem rede, não guarda 401/500 nem HTML, devolve
  503 `offline` sem cache, e poda o excesso.
- A5 (R5): `resolveSession` usa o lembrado só em falha de rede; `rememberUser` apaga `ay-api-v1` ao trocar
  de usuário; sessão nula apaga cache e lembrado; a faixa offline aparece e some com os eventos do navegador.
- A6 (R6): a migração cria as tabelas com padrões, `endpoint` único e cascata ao apagar o membro.
- A7 (R7): `encryptPayload` reproduz o vetor da RFC 8291; o JWT do VAPID verifica com a chave pública e
  tem `aud`/`exp`/`sub`; `generateVapidKeys` produz par válido; `parseVapidConfig` desliga config parcial
  ou inválida; `sendPush` envia os cabeçalhos certos e traduz 404/410 em `gone`.
- A8 (R8): rotas de config, inscrição (validação, upsert, troca de membro), leitura, remoção, teste e
  `push_disabled`; fora da org 403; endpoint fora da lista 400.
- A9 (R9): destinatários de aprovação (autor, tarefa, donos como reserva, escopo dono, `add_rule`), pergunta
  (`asked_member_id`) e `task_blocked`/`task_done` (só se vê a tarefa); preferências filtram; sem detalhes
  não leva título nem agente; o mesmo item não sai duas vezes; `gone` apaga a inscrição; aprovação já
  decidida não envia.
- A10 (R11): `buildNotification` monta título/corpo em PT-BR e EN-US para cada tipo, com e sem detalhes, e
  cai no genérico com payload inválido; o handler `push` chama `showNotification` dentro de `waitUntil`.
- A11 (R12): `notificationclick` foca e navega a janela existente, abre uma nova sem janela e ignora URL de
  outra origem.
- A12 (R13): a aba Notificações mostra cada estado (sem suporte, desligado no servidor, permissão negada),
  ativa (pede permissão, inscreve, salva com idioma) e desativa (cancela e apaga), salva a troca de cada
  interruptor e envia teste; paridade de chaves PT/EN.

## Seams

- Web: `apps/web/src/pwa/manifest.ts`, `apps/web/scripts/check-dist.ts` (+ `src/checkDist.test.ts`),
  `apps/web/src/sw/*.ts` (+ testes), `apps/web/src/sw.ts` (só cola), `apps/web/src/pwa/offline.ts`,
  `apps/web/src/push/*` (API, cliente do navegador e seção de Configurações com dependências injetáveis).
- Servidor: `apps/server/src/push/webpush.ts`, `push/config.ts`, `push/routes.ts`
  (`registerPushRoutes`), `push/dispatcher.ts` (`createPushDispatcher` com `send` injetável).
- Banco: `packages/db/drizzle/0047_push_subscriptions.sql`, `src/schema.ts`.

## Ordem de trabalho (TDD)

Por grupo de critérios: commit `test:` (vermelho) e depois `feat:` (verde), na ordem A1–A2, A3–A4 e
A10–A11, A5, A6, A7, A8, A9, A12.
