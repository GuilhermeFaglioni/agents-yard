# Passo 11 · Fatia 3 — Dono por pessoa

## Objetivo

Cada agente tem uma pessoa dona dentro da organização. Quem criou o agente, ou quem a org designar,
configura o próprio agente (instruções, objetivos, regras, memória) sem depender de ser owner da org.
Hoje quase tudo passa por `requireOwner`, o que força cada agente a ser decidido por quem administra a org.

## Fora de escopo

Times como dono, transferência em massa, convite de membros e mudança de papel na org (`members.role`
continua como está). Realtime e UI de permissões avançadas.

## Requisitos

- R1: coluna `agents.owner_member_id` (nullable, FK para `members.id`, mesma org). Agente novo grava o
  membro que o criou. Agente antigo fica `null` e segue decidido só pelo owner da org (compatibilidade).
- R2: nova função de autorização `canManageAgent(member, agent)`: verdadeira para `role = 'owner'` da org
  ou para `member.id = agent.ownerMemberId`. Falsa para os demais, inclusive membro comum de outra org.
- R3: ações de configuração do agente (editar, objetivos, regras, memória, desativar) passam a usar
  `canManageAgent`. Ações de org (membros, papéis, billing, configurações da org, apagar org) continuam em
  `requireOwner`.
- R4: só o owner da org ou o dono atual muda `owner_member_id`. Um membro comum não pode se transferir
  nem transferir agente para outra pessoa.
- R5: a lista de agentes marca quais o membro pode gerenciar (campo `canManage` no DTO). A UI esconde
  ações que o servidor recusaria.

## Casos de borda

Membro removido da org perde o acesso ao agente que possuía; o agente fica com `owner_member_id`
apontando para membro inativo, e só o owner da org pode reatribuir. Agente de outra org nunca é
gerenciável, mesmo que o `member.id` coincida. Agente com `owner_member_id = null` só é gerenciável
pelo owner da org.

## Critérios de aceite

- A1 (R1, db): agente criado grava `owner_member_id`; FK rejeita membro de outra org; agente antigo aceita null.
- A2 (R2, server/auth): `canManageAgent` aceita owner da org e o dono; recusa membro comum não-dono,
  agente sem dono para membro comum e agente de outra org.
- A3 (R3, server): membro comum dono consegue editar objetivos e regras do próprio agente (200); o
  mesmo membro recebe 403 ao editar agente de outro dono e ao mexer em membros da org.
- A4 (R4, server): membro comum não consegue reatribuir o dono (403); owner da org consegue (200).
- A5 (R5, server): listagem de agentes traz `canManage` correto para cada linha.
- A6 (R5, web): botões de editar e de objetivos somem quando `canManage` é falso e aparecem quando é verdadeiro.

## Seams

`packages/db` (schema.test.ts), `apps/server` (testes de permissão em `app.test.ts` e rotas de agente e
objetivos), `apps/web` (lista de agentes e aba de objetivos). Engine não muda, exceto se `requireOwner`
estiver lá.

## Ordem de trabalho (TDD)

Um commit `test:` por critério antes do `feat:`. Migração escrita à mão, como na 0042. Antes de tocar
nos 51 usos de `requireOwner`, classificar cada um como "da org" ou "do agente" e registrar a lista no commit de docs.

## Classificação dos usos de `requireOwner` (passo 0)

Contagem: 52 chamadas reais (47 diretas em `apps/server/src/app.ts` + 5 via `ownerOf` em
`apps/server/src/screen-routes.ts`). As 51 ocorrências do nome no grep incluem as definições
(`app.ts:1099`, `screen-routes.ts:60`, `:215`) e a desestruturação (`app.ts:5705`).

### Do agente (vira `canManageAgent`): 13

- `app.ts`: PATCH `/agents/:agentId` (1495), PATCH `/memory` (1543), DELETE `/agents/:agentId` (1564),
  GET `/collections` (2803), GET `/collections/:name/records` (2812), DELETE `/records/:recordId` (2826),
  POST/PATCH/DELETE `/goals` (2838, 2848, 2860).
- `screen-routes.ts`: PATCH `/browser-desktop` (225), PUT `/browser-domains` (294), PUT `/desktop-apps` (348),
  POST `/browser-profile/reset` (395).

### Da org (continua `requireOwner`): 39

- Times: POST (1642), PATCH (1673), DELETE (1703).
- Canal: DELETE (1764). Configurações da org: PATCH `/settings` (1850).
- Skills (biblioteca da org): GET content (3208), POST (3223), import-zip (3364), import-directory (3394),
  PATCH (3445), DELETE (3585), POST files (3603), DELETE file (3836), GET file content (3864).
- MCP servers: POST (4328), connect (4420), PATCH (4754), DELETE (4992). Conectores: install (5088).
- CLI tools: POST (5379), check-command (5422), check (5450), PATCH (5511), DELETE (5603).
- Máquinas: POST `/machines/:machineId/permissions/recheck` (`screen-routes.ts:458`).

### Ambíguos (escolha mais restritiva → da org): 14 (já incluídos nas 39 da org)

- POST `/agents` (1474): criação segue só do owner da org; o dono gravado é o criador. Abrir criação a membros é decisão futura.
- Membros de time, adicionar/remover agente (1710, 1717): mudam estrutura da org.
- Rotinas, 7 rotas (1870, 1895, 1906, 1913, 1920, 1927, 1941): podem ser de agente ou de time; decisão futura.
- Atribuição de skill a agentes (PUT targets 3508, PUT agents 3552): skills são biblioteca da org.
- Atribuição de MCP servers e CLI tools ao agente (PUT 5677, 5691): concedem acesso a máquinas; restritivo.

## Desvios e pendências registradas na implementação

- A1 (resolvida em a75cf39): a FK composta `(owner_member_id, org_id) -> members(id, org_id)` está na
  migração 0043 (SQL escrito à mão, sem snapshot) e agora também em `schema.ts`, com a unique `members_id_org_unique`.
- R4: a spec diz "owner da org ou dono atual", mas também que membro comum não se transfere. Foi
  implementado o mais restritivo: só o owner da org reatribui o dono (`PATCH /agents/:agentId/owner`).
- R1 (criação, resolvida em 0834cc4): teste de criação grava `owner_member_id` do owner criador e
  `canManage` true para ele. Passou no primeiro run, porque o comportamento já existia em `POST /agents`
  (sem vermelho prévio). A criação continua só do owner da org.
- A22 (`screen-routes.test.ts`): o código de erro de membro sem permissão passou de `not_owner` para
  `not_agent_owner`. Escolha deliberada, registrada no commit de teste.
- A3, A4 e A5 foram escritos juntos num único commit `test:` e A6 (web) também; os commits `feat:`
  seguem a ordem TDD. Sem fazer squash.
- Rotinas, times, skills, MCP e CLI continuam em `requireOwner` (classificação acima). Realtime das
  permissões não foi tocado.

## Resultado das suítes no HEAD (12/12/2026, após 0834cc4)

- Engine: 361 pass, 0 fail (20 arquivos, ~7 min).
- Server (`apps/server`): 244 pass, 0 fail (20 arquivos).
- `bun run typecheck` da raiz: exit 0.
- Pendências da fatia 3 fechadas. Sobra só o biome (formatação de `schema.ts`, `screen-routes.ts`,
  `AgentGoalsTab.tsx`), que já existia no baseline.
