# Passo 12 · Fatia 11 — Paleta de comandos (⌘/Ctrl+K), busca global e atalhos (GUI-26)

## Objetivo

A paleta ⌘K de hoje (`apps/web/src/shell/CommandPalette.tsx`) só filtra, no cliente, canais, agentes,
times e tarefas, numa lista sem grupos. A fatia a transforma no ponto único de "ir a qualquer lugar e
fazer qualquer coisa": grupos rotulados, páginas e configurações, ações rápidas, busca global por
palavra-chave em mensagens, tarefas e agentes no servidor, destaque do termo e uma folha de atalhos de
teclado, tudo só por teclado, com leitor de tela, em PT-BR e EN-US.

## Decisões (autonomia do dono, 17/12)

- **Estender, não reescrever.** `filterItems`, `goPalette` e o padrão combobox + listbox continuam; o
  `PaletteItem` ganha tipos novos (`page`, `action`, `message`) e campos opcionais (`snippet`, `run`,
  `keywords`).
- **Busca no servidor por palavra-chave** (`ILIKE` com `%`, `_` e `\` escapados; o escape padrão do
  Postgres é `\`). Sem acento-insensível (não há `unaccent` no PGlite) e sem ranking: mais recentes
  primeiro. Busca semântica é a GUI-31.
- **Visibilidade igual à das listas que já existem:** mensagens só de canais e DMs em que a pessoa é
  membro (`channel_members`, como `listChannels`); DMs entre agentes sem pessoa ficam de fora da busca
  (a lateral também não as lista). Tarefas com a mesma regra de `listTasks` (sem canal de origem, criada
  por ela, atribuída a ela ou membro do canal de origem), subtarefas incluídas. Agentes: todos os não
  apagados da org (a lista de agentes já é aberta a todo membro). Mensagens de sistema ficam de fora.
- **Rota única** `GET /api/orgs/:orgId/search?q=&limit=` com três grupos; limite por grupo padrão 5,
  máximo 20. Consulta com menos de 2 caracteres (depois de `trim`) devolve grupos vazios sem consultar o
  banco. A consulta é cortada em 100 caracteres.
- **Trecho (snippet)** calculado no servidor: até 40 caracteres antes e 80 depois da primeira ocorrência,
  espaços colapsados, `…` nas pontas cortadas. Tarefa só traz trecho quando o termo está na descrição e
  não no título; agente, quando está na descrição.
- **Ações rápidas que já existem no produto:** novo agente e novo time (só dono, mesmas rotas da lateral),
  nova tarefa (rota nova `/tasks?new=1` abre o modal de criação que já existe), novo canal, nova DM,
  alternar tema e "Atalhos de teclado".
- **Pedidos de aprovação pendentes:** rota nova `GET /api/orgs/:orgId/approvals/pending` com os pedidos
  pendentes e não expirados, em canais de que a pessoa é membro e que ela pode decidir (dona da org; ou
  escopo `channel` e: `add_rule`, ou ela escreveu a mensagem que disparou a run). O caminho "vê a tarefa
  da run" do gateway fica de fora (subconjunto seguro: nunca lista o que ela não pode decidir).
  **A paleta não aprova direto:** "Revisar pedido" leva ao canal onde está o cartão com Diretório, Motivo
  e Risco. Aprovar sem ler o risco seria um atalho perigoso; a decisão continua no cartão.
- **Pausar/retomar agente fica fora:** o produto não tem pausa de agente (nem rota nem estado). Só existe
  pausa de rotina. Vira issue própria se o dono quiser.
- **Mensagem leva ao canal** (não existe link para uma mensagem específica). O resultado mostra o trecho
  com destaque, o canal e quem escreveu.
- **Atalhos:** digitar `?` sozinho na paleta (ou escolher "Atalhos de teclado") mostra a folha de atalhos
  no lugar dos resultados: ⌘K/Ctrl+K, `[`, ↑/↓, Enter, Esc e `?`. O rótulo da tecla de comando segue a
  plataforma (⌘ no Mac, Ctrl nos outros).
- **Debounce de 200 ms** na busca do servidor; resposta velha (de uma consulta anterior) é descartada.
  Falha da busca mostra aviso discreto no grupo Mensagens e não derruba os resultados locais.
- **Visual:** `<mark>` com `--ay-warn-soft` e texto herdado (tokens, nada de cor solta); rótulo de grupo
  em versalete pequeno com `--ay-fg-subtle`; sem animação nova (a paleta herda o modal, que já respeita
  movimento reduzido).
- **Textos novos** num arquivo próprio `apps/web/src/i18n/passo12palette.ts` (uma linha de spread por
  língua em `i18n/index.ts`, para conflitar o mínimo com os PRs #9 e #10).

## Fora de escopo

- Busca semântica (GUI-31), acento-insensível, ranking por relevância, paginação de resultados.
- Pausar/retomar agente; aprovar ou negar direto pela paleta.
- Link profundo para uma mensagem dentro do canal.
- Atalhos globais novos além de ⌘K e `[` (ex.: `g c` para canais).

## Requisitos

- R1 (servidor): `GET /api/orgs/:orgId/search?q=&limit=` devolve `{ messages, tasks, agents }`.
  `messages[]`: `{ id, channelId, author: { kind: 'member'|'agent', id, name }, createdAt, snippet }`.
  `tasks[]`: `{ id, title, status, snippet: string|null }`. `agents[]`: `{ id, name, handle, snippet: string|null }`.
  403 `not_member` para quem não é da org.
- R2 (servidor): visibilidade conforme as decisões (mensagens só de canais/DMs em que é membro; tarefas pela
  regra de `listTasks`; agentes não apagados da org).
- R3 (servidor): `q` com menos de 2 caracteres devolve grupos vazios; `%`, `_` e `\` valem literalmente;
  `limit` (1 a 20, padrão 5) limita cada grupo; mais recentes primeiro.
- R4 (servidor): `GET /api/orgs/:orgId/approvals/pending` devolve `{ approvals: [{ id, channelId, agent: { id, name }, title, risk }] }`
  conforme as decisões.
- R5 (web): `highlight(text, query)` envolve cada ocorrência do termo (sem diferenciar maiúsculas, sem
  `#`/`@` iniciais, caracteres de regex tratados como texto) em `<mark>`; a paleta usa isso no rótulo, na
  dica e no trecho.
- R6 (web): a paleta mostra grupos rotulados (`role="group"` + `aria-labelledby`), na ordem Ações, Canais,
  Agentes, Times, Tarefas, Páginas, Mensagens; a navegação por setas atravessa os grupos; Enter executa;
  `aria-activedescendant` aponta a opção ativa; um `role="status"` anuncia quantos resultados há.
- R7 (web): itens locais novos: páginas (Tarefas, Rotinas, Arquivos, Agentes, Times e cada aba de
  Configurações) e ações (novo agente e novo time só para dono, nova tarefa, novo canal, nova DM,
  alternar tema, atalhos de teclado, revisar cada pedido pendente). Item com `run` executa a função; os
  outros seguem `goPalette`.
- R8 (web): com 2+ caracteres, depois do debounce, a paleta chama a busca do servidor e mostra o grupo
  Mensagens; tarefas e agentes do servidor que a filtragem local não trouxe entram nos grupos deles com o
  trecho; consulta mais curta não chama o servidor; falha mostra aviso.
- R9 (web): `?` sozinho ou a ação "Atalhos de teclado" mostram a folha de atalhos (lista de definição com
  `<kbd>`), sem opções na listbox.
- R10 (web): `/tasks?new=1` abre o modal "Nova tarefa"; fechar o modal tira o parâmetro.
- R11 (web): todos os textos novos existem em PT-BR e EN-US com as mesmas chaves; CSS novo só com tokens.

## Contratos

```ts
// apps/web/src/chat/api.ts
export type SearchResultsDTO = {
  messages: {
    id: string;
    channelId: string;
    author: { kind: 'member' | 'agent'; id: string; name: string };
    createdAt: string;
    snippet: string;
  }[];
  tasks: {
    id: string;
    title: string;
    status: TaskStatus;
    snippet: string | null;
  }[];
  agents: {
    id: string;
    name: string;
    handle: string;
    snippet: string | null;
  }[];
};
export type PendingApprovalDTO = {
  id: string;
  channelId: string;
  agent: { id: string; name: string };
  title: string;
  risk: 'low' | 'medium' | 'high' | null;
};
// ChatApi: search(orgId, q, limit?) e pendingApprovals(orgId)

// apps/web/src/shell/CommandPalette.tsx
export type PaletteItem = {
  id: string;
  kind: 'channel' | 'agent' | 'team' | 'task' | 'page' | 'action' | 'message';
  label: string;
  hint?: string;
  snippet?: string;
  keywords?: string;
  href?: string;
  run?: () => void;
};
```

## Casos de borda

- `q` só com espaços, 1 caractere ou `#a`: vazio sem consulta ao banco (servidor) e sem chamada (web).
- `q = "50%"` não casa "500" (o `%` é literal); `q = "a_b"` não casa "axb".
- Canal apagado (`deleted_at`) não aparece na busca de mensagens.
- Pedido `deciderScope = 'owner'` não aparece para quem não é dono; pedido expirado ou decidido não aparece.
- Resposta da busca que chega depois de a pessoa já ter digitado outra coisa é descartada.

## Critérios de aceite

- A1 (R1, R2): a busca devolve a mensagem de um canal em que a pessoa é membro, com autor, canal e trecho
  ao redor do termo; não devolve mensagem de canal em que ela não é membro nem de canal apagado; quem não é
  da org recebe 403 `not_member`.
- A2 (R1, R2): tarefas casam por título ou descrição (trecho só da descrição) e respeitam a visibilidade
  (tarefa de canal alheio, não criada nem atribuída a ela, fica de fora); agentes casam por nome, handle ou
  descrição e agente apagado fica de fora.
- A3 (R3): `q` com menos de 2 caracteres devolve grupos vazios; `%` e `_` são literais; `limit` corta cada
  grupo e a ordem é do mais recente.
- A4 (R4): pedidos pendentes listam só os pendentes, não expirados, de canais em que a pessoa é membro e
  que ela pode decidir (dono vê os de escopo `owner`; membro comum vê os que disparou e não vê os de escopo `owner`).
- A5 (R5): `highlight` marca todas as ocorrências sem diferenciar maiúsculas, ignora `#`/`@` iniciais,
  trata `(`, `.` e `*` como texto e devolve o texto puro quando a consulta está vazia.
- A6 (R6): a paleta abre com o campo focado, grupos rotulados na ordem definida, status com a contagem;
  ↓ atravessa de um grupo para o próximo e Enter executa a opção ativa; `aria-activedescendant` segue.
- A7 (R7): ações e páginas aparecem e executam (item com `run` chama a função; página navega); novo agente
  e novo time só aparecem para dono; cada pedido pendente vira "Revisar pedido" que leva ao canal.
- A8 (R8): digitar 2+ caracteres chama a busca uma vez depois do debounce; o grupo Mensagens mostra o
  trecho com `<mark>`; Enter numa mensagem leva ao canal; tarefa do servidor fora da lista local aparece;
  1 caractere não chama; falha mostra aviso e mantém os resultados locais.
- A9 (R9): `?` mostra a folha de atalhos com ⌘K/Ctrl+K, `[`, ↑/↓, Enter, Esc e `?`; a ação "Atalhos de
  teclado" abre a mesma folha.
- A10 (R10): `/tasks?new=1` abre o modal "Nova tarefa".
- A11 (R11): `passo12palette` tem as mesmas chaves em PT-BR e EN-US, sem valor vazio; em EN-US os grupos
  aparecem em inglês; o CSS novo da paleta (`mark`, grupos, atalhos) não tem cor solta.

## Seams

- Servidor: `apps/server/src/search.ts` (`searchOrg`, `pendingApprovalsFor`: funções puras sobre o `db`),
  rotas em `apps/server/src/app.ts`; testes em `apps/server/src/search.test.ts` (via `app.request`,
  `createTestDb`).
- Web: `apps/web/src/shell/CommandPalette.tsx` (`highlight`, `CommandPalette`, `paletteItemsFromSearch`),
  `apps/web/src/shell/paletteCommands.ts` (itens de páginas e ações), `apps/web/src/chat/api.ts`
  (`search`, `pendingApprovals`), `apps/web/src/pages/AppLayout.tsx` (liga tudo),
  `apps/web/src/pages/TasksPage.tsx` + `router.tsx` (`?new=1`). Testes em
  `apps/web/src/shell/passo12.palette.test.tsx` e no teste de tarefas existente.

## Ordem de trabalho (TDD)

Para cada critério: commit `test:` com o teste em vermelho, depois `feat:` mínimo que o torna verde.
