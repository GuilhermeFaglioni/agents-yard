# Passo 12 · 03 — Contexto no cartão de aprovação

Formato decidido pelo dono em 12/12/2026: `ApprovalDTO` ganha `directory`, `reason` e `risk`.

## Requisitos (R)

- **R1 `directory`**: string com o caminho absoluto da pasta de trabalho do agente no momento do pedido. Gravado a partir do `workdir` de `createApproval`. Se o caminho não for absoluto, fica `null`.
- **R2 `reason`**: texto curto livre explicando por que a ação pede aprovação. Vem de `Evaluation.message` (já existe em `policy.ts`), sem mudar a política.
- **R3 `risk`**: enum `low` | `medium` | `high`. Regra inicial: ferramenta `Bash` → `high`; demais ferramentas que pedem aprovação → `medium`. `low` fica reservado para aprovações sem efeito externo (ainda não usado pelo engine).
- **R4 Opcional**: os três campos são nulos no banco (migração 0044, colunas nullable) e opcionais no DTO. Aprovações antigas continuam válidas sem eles.
- **R5 Cartão web**: `ApprovalCard` mostra as linhas "Diretório", "Motivo" e "Risco" (EN: "Directory", "Reason", "Risk") quando o campo existe, e omite a linha quando não existe.
- **R6 Leituras**: `approvalDTO` (engine), a montagem inline em `apps/server/src/app.ts`, `realtime/browser.ts` e `screen/sink.ts` passam os três campos.

## Critérios de aceite (A) — cada um vira teste antes do código

- **A1** (engine, `gateway.test.ts`): pedido de Bash fora do sandbox grava `directory` absoluto igual ao workdir, `reason` igual à mensagem da avaliação e `risk` = `high`.
- **A2** (engine): ferramenta não-Bash que pede aprovação grava `risk` = `medium`.
- **A3** (engine, `approvalDTO`): `workdir` relativo resulta em `directory` = `null`.
- **A4** (db, `schema.test.ts`): as colunas `directory`, `reason`, `risk` existem e aceitam `null`.
- **A5** (server, `app.test.ts`): a lista de aprovações devolve os três campos.
- **A6** (web, `cards.test.tsx`): o cartão mostra "Diretório", "Motivo" e "Risco" com valores; sem os campos, não mostra as linhas.

## Fora desta fatia

- "Tentar de novo" e "Ver log" da falha de run (passo 12, pendência 2).
- Risco calculado por política (hoje é regra fixa por ferramenta).
