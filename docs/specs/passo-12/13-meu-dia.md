# Passo 12 · Fatia 13 — "Meu dia": objetivos, impedimentos, aprovações e entregas (GUI-28)

## Objetivo

Uma tela por pessoa que responde "o que precisa de mim agora?" sem abrir mais nada: os objetivos de todos
os agentes dela (progresso e risco), o que está travado e pede decisão, as aprovações pendentes que ela pode
decidir e as entregas recentes. É o princípio 2 do produto (o humano só é chamado quando importa, com
contexto suficiente para decidir). Cada pessoa vê só o que é dela; o owner da org pode ver o time.

## Fora de escopo

- Virar a tela inicial depois do login. A raiz `/` continua indo para o primeiro canal: a suíte E2E
  (`e2e/helpers.ts`, `auth.setup.ts`, `login.spec.ts`) depende disso e não roda neste ambiente. Trocar a
  inicial fica para a GUI-36 (E2E no CI), junto com o ajuste dessas fixtures.
- Contador "precisa de você" na lateral (exigiria buscar o agregado em todas as páginas).
- Reexecutar tarefa bloqueada por falha de run (`run_failed`): a API existe só no PR #4. Aqui a tarefa
  bloqueada tem "Responder ao impedimento" (comentário, que já reabre a tarefa) e o link para ela.
- Aprovar pela tela algo que a pessoa não pode decidir pela regra do gateway; objetivos concluídos;
  entregas que não são tarefa (respostas de conversa).
- Evento novo de tempo real: a tela revalida com os eventos que já existem.

## Decisões de produto

- **Quem é "dono" no escopo pessoal (`scope=me`)**: agentes não apagados com `owner_member_id` = a pessoa.
  O owner da org também leva os agentes sem dono (legado), como em `canManageAgent`.
- **Escopo do time (`scope=team`)**: todos os agentes não apagados da org. Só o owner da org; membro comum
  recebe **403 `not_owner`** (explícito em vez de rebaixar em silêncio; a web só mostra a troca ao owner).
- **Visibilidade vence escopo**: o escopo só escolhe os agentes; cada item ainda passa pela regra de quem
  pode vê-lo e agir. Pergunta só aparece para quem pode respondê-la (regra de `answerQuestion`: membro do
  canal ou quem vê a tarefa); aprovação só para quem pode decidi-la; tarefa só para quem a vê
  (`canMemberSeeTask`); run falha só para membro do canal da run. Assim o owner, no time, não lê o
  conteúdo de uma DM de outra pessoa com um agente.
- **Risco do objetivo** (regra simples, nesta ordem):
  1. `blocked`: o agente do objetivo tem ao menos um item na lista de impedimentos visível à pessoa
     (pergunta aberta, tarefa bloqueada atribuída a ele ou run falha).
  2. `stalled`: progresso abaixo de 100 e o objetivo sem atualização há mais de 72 h (`updated_at`).
  3. `on_track`: o resto.
     A lista vem ordenada por risco (blocked, stalled, on_track) e depois pelo progresso crescente.
- **Entregas**: tarefas `done` nos últimos 7 dias, mais novas primeiro, no máximo 10. Entrega é critério
  cumprido, não "respondi".
- **Limites**: impedimentos e aprovações até 50 cada (os mais antigos primeiro: quem espera há mais tempo);
  runs falhas só dos últimos 7 dias.

## Requisitos

- R1 (servidor): `GET /api/orgs/:orgId/my-day?scope=me|team` (padrão `me`) devolve `MyDayDTO`.
  400 `invalid_query` para outro `scope`; 403 `not_member` fora da org; 403 `not_owner` para `scope=team`
  de membro comum.
- R2 (servidor): `goals` traz os objetivos `active` dos agentes do escopo, com agente (id, nome, handle),
  `progress`, `updatedAt` e `risk` pela regra acima.
- R3 (servidor): `blocked` junta três tipos, cada um com o agente:
  - `question`: pergunta `pending` e não expirada de um agente do escopo, ou feita à pessoa
    (`asked_member_id`), que ela pode responder;
  - `task`: tarefa `blocked` atribuída a um agente do escopo (no escopo `me`, também criada pela pessoa ou
    atribuída a ela), visível a ela, com `blocker` (motivo, o que precisa, código);
  - `run_failed`: run de conversa (`task_id` e `parent_run_id` nulos) `failed` nos últimos 7 dias, de agente do
    escopo (no escopo `me`, também disparada por mensagem da pessoa), em canal de que ela é membro;
    `retryable: true` (a rota de reexecução existente aceita).
- R4 (servidor): `approvals` traz aprovações `pending` e não expiradas de agente do escopo (no escopo `me`,
  também as disparadas por mensagem da pessoa), só as que ela pode decidir pela regra do gateway
  (`decider_scope = owner` só owner; `add_rule` só membro do canal; demais: owner da org, autor da mensagem
  que disparou a run ou quem vê a tarefa da run). Mesmo formato do `ApprovalDTO` do canal (com
  `directory`, `reason`, `risk`, `toolName`, `addRule`).
- R5 (servidor): `deliveries` traz as entregas pela regra acima (tarefas visíveis à pessoa, de agente do
  escopo; no escopo `me`, também criadas pela pessoa).
- R6 (web): página "Meu dia" em `/my-day`, item na lateral (seção Trabalho, primeiro), com quatro seções:
  "Precisa de você" (aprovações e impedimentos), "Objetivos", "Entregas recentes". Estado vazio útil em
  cada uma; "Nada precisa de você agora" quando não há aprovação nem impedimento.
- R7 (web): ações na própria tela, pelas APIs existentes: aprovar/negar com o mesmo `ApprovalCard`; responder
  pergunta com o mesmo `QuestionCard`; "Tentar de novo" na run falha (`retryRun`); "Responder ao
  impedimento" na tarefa bloqueada (`commentTask`); links para o canal, a tarefa e a aba Objetivos do agente.
  Depois de cada ação a tela revalida.
- R8 (web): tempo real sem polling: `task.updated`, `run.updated`, `approval.updated`, `question.updated`,
  `agent.updated`, `agent.deleted` e `agent.activity` revalidam a consulta `['myDay', orgId, …]`; ao
  reconectar, também.
- R9 (web): owner da org vê a troca "Eu / Time" (grupo de botões com `aria-pressed`); membro comum não.
- R10 (web): PT-BR e EN-US em `i18n/passo12myday.ts` (uma linha por língua no `i18n/index.ts`); CSS só com
  tokens `--ay-*`; movimento reduzido; seções com título e `aria-labelledby`; risco com ícone e rótulo
  (nunca só cor); progresso com `role="progressbar"`.

## Contrato

```ts
type MyDayRisk = 'blocked' | 'stalled' | 'on_track';
type MyDayAgent = { id: string; name: string; handle: string };
type MyDayDTO = {
  scope: 'me' | 'team';
  goals: Array<{
    id: string;
    agent: MyDayAgent;
    text: string;
    progress: number;
    updatedAt: string;
    risk: MyDayRisk;
  }>;
  blocked: Array<
    | {
        kind: 'question';
        id: string;
        agent: MyDayAgent;
        channelId: string | null;
        taskId: string | null;
        question: QuestionDTO;
        createdAt: string;
      }
    | {
        kind: 'task';
        id: string;
        agent: MyDayAgent | null;
        title: string;
        channelId: string | null;
        blocker: { reason: string; needs: string; code: string | null } | null;
        createdAt: string;
      }
    | {
        kind: 'run_failed';
        id: string;
        agent: MyDayAgent;
        channelId: string;
        errorCode: string | null;
        errorMessage: string | null;
        retryable: boolean;
        createdAt: string;
      }
  >;
  approvals: Array<ApprovalDTO & { taskId: string | null; agent: MyDayAgent }>;
  deliveries: Array<{
    id: string;
    title: string;
    agent: MyDayAgent | null;
    channelId: string | null;
    completedAt: string;
  }>;
};
```
`createdAt` do item é quando passou a pedir a pessoa (criação da pergunta, `updated_at` da tarefa
bloqueada, `finished_at` da run). `blocked` vem do mais antigo para o mais novo.

## Casos de borda

- Agente apagado: some de tudo (objetivos e itens).
- Pergunta ou aprovação expirada (`expires_at` no passado), mesmo com status `pending`: não aparece.
- Run falha reexecutada volta a `queued` (mesma linha): sai da lista sozinha.
- Tarefa atribuída a time ou pessoa: aparece em `blocked` e `deliveries` com `agent: null` só pelo critério
  da pessoa (criada por ela ou atribuída a ela) no escopo `me`; no time, só tarefas de agente.

## Critérios de aceite

- A1 (R1, R2): membro A, com `scope=me`, vê os objetivos ativos do próprio agente e não os do agente de B
  nem objetivos concluídos; owner com `scope=me` vê também o agente sem dono.
- A2 (R1): owner com `scope=team` vê os objetivos dos agentes de A e de B; membro com `scope=team` recebe
  403 `not_owner`; `scope=x` recebe 400 `invalid_query`; quem não é da org recebe 403.
- A3 (R2): risco `blocked` para o agente com tarefa bloqueada, `stalled` para objetivo parado há mais de
  72 h com progresso abaixo de 100, `on_track` para o resto, nessa ordem na lista.
- A4 (R3): A vê a pergunta aberta do próprio agente no canal dele, a tarefa bloqueada do próprio agente e
  a run de conversa falha do próprio agente (`retryable: true`); não vê os itens equivalentes do agente de B;
  pergunta expirada não aparece; run falha de tarefa não aparece como `run_failed`.
- A5 (R4): A vê a aprovação pendente que disparou no próprio agente; não vê a de B (não pode decidir);
  owner com `scope=team` vê as duas; aprovação `decider_scope = owner` não aparece para membro; expirada
  não aparece.
- A6 (R5): entregas trazem a tarefa `done` recente do agente de A, não a de B nem a concluída há mais de
  7 dias, no máximo 10, mais nova primeiro.
- A7 (R6): a página mostra as seções com os dados do `myDay` e, sem aprovação nem impedimento, "Nada precisa
  de você agora"; objetivo mostra progresso (`progressbar`) e risco com rótulo.
- A8 (R7): aprovar pela tela chama `decideApproval` e revalida; responder a pergunta chama
  `answerQuestion`; "Tentar de novo" chama `retryRun` com o id da run; "Responder ao impedimento" chama
  `commentTask` com o texto.
- A9 (R8): um evento `approval.updated` (e os demais da lista) revalida o "Meu dia" sem polling;
  eventos fora da lista não revalidam.
- A10 (R9): owner vê "Eu / Time" e trocar busca `scope=team`; membro comum não vê a troca.
- A11 (R6, R10): a lateral tem o item "Meu dia" que leva a `/my-day`; PT-BR e EN-US com as mesmas chaves e
  sem valor vazio.

## Seams

- Servidor: `apps/server/src/my-day.ts` (`loadMyDay(db, { orgId, member, scope, now })`, puro sobre o
  banco) e a rota em `apps/server/src/app.ts`. Testes em `apps/server/src/my-day.test.ts` pela rota HTTP
  (`createApp` + PGlite + gateway real).
- Web: `apps/web/src/chat/api.ts` (`myDay` em `ChatApi`, tipos em `chat/types.ts`), página
  `apps/web/src/pages/MyDayPage.tsx`, rota em `router.tsx`, item em `shell/Sidebar.tsx`, revalidação em
  `team/useTeamRealtime.ts` (`isMyDayEvent`), fake em `chat/fakeMyDay.ts`. Testes em
  `apps/web/src/pages/passo12.myDay.test.tsx`.

## Ordem de trabalho (TDD)

Para cada critério: commit `test:` com o teste em vermelho, depois `feat:` mínimo que o torna verde.
