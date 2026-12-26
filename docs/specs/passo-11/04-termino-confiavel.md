# Passo 11 · Fatia 4 — Término confiável (sandbox e anti-URL)

## Objetivo

Garantir que o agente termine o turno de forma previsível quando o Bash é bloqueado pelo sandbox:
ele pede aprovação pela ferramenta em vez de desistir ou mandar a pessoa rodar no terminal, e não
abre site diferente do pedido. O que foi validado aqui é o comportamento do engine; o comportamento
do modelo em execução real não é testável neste ambiente.

## Fora de escopo

Validação em execução real com provedor e sandbox de verdade; isolamento por usuário/cgroups no Linux;
mudança de prompt além das regras já existentes; polimento de design do chat.

## Requisitos

- R1: `WORK_RULES` contém as regras de sandbox (repetir com `dangerouslyDisableSandbox: true`, não
  afirmar bloqueio sem rodar, não pedir terminal) e a regra anti-URL ("Nunca abra um site diferente do pedido").
- R2: se a resposta afirma bloqueio do sandbox (`claimsSandboxBlock`) sem nenhum Bash no turno, o engine
  refaz o turno uma única vez com `SANDBOX_NUDGE`.
- R3: o laço de aviso é limitado: depois do aviso, uma nova afirmação de bloqueio não gera novo turno.
- R4: se houve Bash no turno, não há aviso.
- R5: o gateway e a policy aceitam `dangerouslyDisableSandbox: true` só como pedido de aprovação, não
  como permissão automática (coberto em `policy.test.ts` e `gateway.test.ts`; não é reescrito aqui).

## Casos de borda

Resposta que cita "terminal" sem pedir para rodar não dispara aviso; "Terminal de vendas" não é bloqueio;
pedido de site diferente do informado não é validado por teste de comportamento (só por prompt).

## Critérios de aceite

- A1 (R1): `WORK_RULES` contém as frases de sandbox e de anti-URL. Já coberto por
  `regras de trabalho: bloqueio do sandbox se prova rodando…` em `execute-run.test.ts`.
- A2 (R2): primeira afirmação sem Bash gera um segundo turno com `SANDBOX_NUDGE`. Já coberto por
  `sandbox: resposta que afirma bloqueio sem Bash é refeita uma vez com aviso`.
- A3 (R3): se a segunda resposta também afirmar bloqueio sem Bash, o engine **não** faz terceiro turno
  (`prompts` tem exatamente 2 entradas). Teste novo.
- A4 (R4): já coberto por `sandbox: sem nova chamada de Bash não repete quando já houve Bash no turno`.
- A5 (R1, anti-URL): sem validação por teste de comportamento; registrado como limite (depende do modelo).

## Seams

`packages/engine/src/execute-run.test.ts` (A1–A4), `execute-run.ts` (`WORK_RULES`, `claimsSandboxBlock`,
laço com `sandboxRetried`), `gateway/policy.test.ts` (R5).

## Ordem de trabalho (TDD)

Um commit `test:` para A3 citando o critério. Se passar no primeiro run, o código já está certo e
não há `fix:`; o resultado é registrado sem inventar vermelho.
