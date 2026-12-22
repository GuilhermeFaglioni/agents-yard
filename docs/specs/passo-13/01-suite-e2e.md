# Passo 13 · Fatia 1 — Suíte E2E com Playwright (GUI-34)

## Objetivo

Rede de segurança funcional antes do redesenho completo da UI: testes de ponta a ponta que sobem
Postgres real, API e web de dev e exercitam os fluxos principais pelo navegador.

## Fora de escopo

Regressão visual (capturas de referência), runner/agente real (a máquina fica offline), CI.

## Requisitos

- R1: `bun run e2e` sobe o banco, migra, semeia, sobe API e web e roda a suíte sem passos manuais.
- R2: os seletores usam só papel e rótulo acessível (`getByRole`, `getByLabel`), nunca classe CSS,
  porque a UI será refeita; textos são os de PT-BR.
- R3: em falha, o teste salva screenshot; traces ficam desligados.
- R4: o banco do E2E é descartável e isolado do desenvolvimento (cluster temporário na porta 54329,
  ou `E2E_DATABASE_URL` apontando para um banco vazio de propósito).

## Critérios de aceite

- A1 (R1): entrar com e-mail e senha do seed leva ao canal `geral`; senha errada mostra erro e fica no login.
- A2 (R1): o assistente "Novo agente" (3 etapas) cria o agente, que aparece na lista lateral.
- A3 (R1): no canal, escolher `@yardie` no seletor de menção e enviar publica a mensagem com a menção.
- A4 (R1): o assistente "Nova tarefa" (4 etapas) cria a tarefa, que aparece em "Em andamento" em Tarefas.
- A5 (R1): na aba Objetivos de um agente, é possível criar, concluir e remover um objetivo.

## Seams

Navegador real (Chromium) contra `http://localhost:5173`; arquivos em `e2e/`.
