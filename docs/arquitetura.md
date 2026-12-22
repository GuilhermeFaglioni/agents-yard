# Agents Yard — Arquitetura

> Complementa `docs/produto.md`. Referência de estudo (nunca cópia): `agentes-chat/` e o documento
> do motor. Decisões grandes ganham um ADR em `docs/adr/`.

## 1. Visão geral

```
 Navegador (Web)  ──HTTPS + WS (Tailscale)──►  Servidor TS (Bun + Hono)  ◄──WS de saída──  Runner Go
                                                  │                                        (Mac → Linux)
                                                  ▼
                                              PostgreSQL (dados + fila outbox + NOTIFY)
```

- **Servidor** é a fonte da política: decide quem age, com que ferramentas, com que orçamento, e quando
  um trabalho terminou.
- **Runner** é o computador do agente: executa e devolve resultados. Só **reduz** acesso, nunca amplia.
- **PostgreSQL** é a única dependência.

## 2. Stack

| Peça                        | Escolha                                                                   |
| --------------------------- | ------------------------------------------------------------------------- |
| Servidor                    | TypeScript, Bun, Hono, Drizzle                                            |
| Banco e fila                | PostgreSQL; jobs numa tabela outbox com `FOR UPDATE SKIP LOCKED`          |
| Tempo real                  | WebSocket do Bun + `LISTEN/NOTIFY`                                        |
| Web                         | React, Vite, TanStack Router e Query                                      |
| Runner                      | Go, binário único (macOS e Linux)                                         |
| Protocolo servidor ↔ runner | JSON sobre WebSocket, definido em JSON Schema, tipos gerados para TS e Go |
| Deploy                      | Docker Compose (app + Postgres)                                           |
| Acesso remoto               | Cloudflare Tunnel (domínio público)                                       |
| Autenticação                | Better Auth (self-hosted)                                                 |
| Celular                     | PWA                                                                       |
| Idiomas                     | PT-BR e EN-US                                                             |

## 3. Monorepo

```
apps/
  server/        API, realtime, workers, motor
  web/           interface
runner/          Go
packages/
  db/            schema e migrações
  engine/        motor (executor, término, gateways, dispatch)
  providers/     adaptadores de modelos (API)
  protocol/      JSON Schema do protocolo + tipos gerados
  ui/            componentes
docs/
  produto.md, arquitetura.md, adr/
```

## 4. Servidor: o motor

| Módulo               | Responsabilidade                                                                                                                                                                    |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mensagens & Dispatch | Posta mensagem e enfileira na mesma transação. Resolve quem age: @menção; senão, se o canal tem "agentes respondem sempre", chefe do canal → chefe do time → bot do workspace       |
| Gatilhos             | Rotinas agendadas, webhooks, eventos do app, tarefas atribuídas                                                                                                                     |
| Outbox / Jobs        | Fila durável: prioridades 0/1/2, lease com renovação, `dedupe_key`, retentativas                                                                                                    |
| Executor             | Execução como máquina de estados: `queued → running → (waiting_approval \| waiting_input)* → done \| failed \| canceled`, com transição compare-and-set e transcript somente-anexar |
| Controle de término  | Um único ponto decide: continuar, esperar, perguntar ou feito. Feito = critério de aceite cumprido ou impedimento escalado. Inclui orçamento de empurrões e detector de círculos    |
| Tool Gateway         | Único caminho de ferramenta: escopo lido do banco a cada chamada, validação de esquema, aprovação com `action_hash` e `executed_at`                                                 |
| Model Gateway        | Toda chamada de API: orçamento reservado antes, uso real depois                                                                                                                     |
| Stretch / anti-loop  | Teto de trabalho autônomo entre agentes por intervenção humana                                                                                                                      |
| Contexto & Memória   | Prompt com prefixo estável; memória, skills e regras criadas pelos próprios agentes                                                                                                 |
| Conectores           | MCP como padrão; WhatsMiau como conector próprio                                                                                                                                    |
| Proxy de git         | GitHub App; o token nunca vai à máquina; push só em ramos permitidos, fast-forward                                                                                                  |
| Fila de máquina      | 3 ranks, ritmo entre turnos, só a cabeça da fila pergunta ao runner                                                                                                                 |

### Cérebros

Interface única `Brain`, que emite eventos (texto, chamada de ferramenta, uso, limite, fim, erro) e nunca
toca banco, ferramentas ou aprovações.

- **API** (pelo Model Gateway): Anthropic, DeepSeek, OpenRouter.
- **CLI no runner** (pela ponte MCP, que expõe as ferramentas do Tool Gateway): Claude Code, Codex,
  OpenCode, Antigravity.
- O runner reporta os comandos que o CLI roda por conta própria como passos, para manter a visibilidade.

## 5. Runner

- Conecta **de dentro para fora**: pareamento por código de uso único, token guardado como hash.
- **Supervisor** segura o socket e o token; um **worker por agente** executa.
- **Isolamento:** no macOS, pastas por agente e o mesmo usuário (isolamento fraco, aceito). No Linux, um
  usuário do sistema por agente e cgroups.
- **Admissão por memória** antes de cada turno, liberando primeiro os CLIs ociosos.
- **Tarefas longas** com wrapper destacado e journal; sobrevivem a reinício.
- **Navegador e desktop** do agente.
- Protocolo com inteiro de versão e tabela de recursos; operação desconhecida é ignorada.

## 6. Dados principais

orgs, membros, **times**, canais (com chefe e "agentes respondem sempre"), mensagens, threads, **tarefas**,
agentes, máquinas, `outbox`, `agent_runs`, `agent_run_steps`, `approvals`, `usage_records`,
orçamento, escopos, memória e skills.

Tudo carrega `org_id`.

## 7. Decisões de plataforma

- **Só web**, instalável como **PWA** para uso no celular. Sem app desktop nem nativo.
- **Exposição:** Cloudflare Tunnel publica a web num domínio público, sem abrir portas. O runner continua
  conectando de dentro para fora.
- **Login:** Better Auth, self-hosted, dentro do próprio servidor, no mesmo Postgres.
- **Tudo junto no início:** servidor, Postgres e runner no MacBook. Migração para Linux depois.

## 8. Open source primeiro

Regra: **só codamos o core do negócio.** Tudo que não é diferencial vem de open source, com a menor
camada de cola possível.

**Core (escrevemos):** dispatch e chefes, executor (máquina de estados), controle de término,
Tool Gateway e aprovações, Model Gateway e orçamento, stretch/anti-loop, memória e autoaprendizado,
times e tarefas como conceito de agente, e o runner fino (isolamento, admissão, ponte de cérebros).

**Não core (compramos de open source):** autenticação, ORM, fila, adaptadores de modelos, MCP,
componentes de UI, editor, PWA, navegador, VNC, agendamento, e os próprios CLIs dos cérebros.

**Chat:** próprio, montado com peças prontas (shadcn/ui, Tiptap). Chat, tarefas, cartões e passos ao vivo
são inseparáveis do motor, então integrar via bots de um chat externo custaria mais do que economiza.
A v1 do chat é enxuta: canais, threads, DMs e menções. Presença, busca, uploads e reações vêm depois.

Detalhe: onde uma biblioteca open source madura resolve, usamos em vez de escrever. Toda dependência precisa ter licença compatível
(MIT, Apache, BSD), ser mantida, e ficar atrás de uma interface nossa quando for peça central.

| Necessidade                     | Candidato                                                                           | Situação            |
| ------------------------------- | ----------------------------------------------------------------------------------- | ------------------- |
| Autenticação                    | Better Auth                                                                         | decidido            |
| ORM e migrações                 | Drizzle                                                                             | decidido            |
| HTTP + OpenAPI                  | Hono + `@hono/zod-openapi`                                                          | decidido            |
| Fila de jobs no Postgres        | pg-boss ou Graphile Worker, avaliar contra outbox próprio                           | avaliar             |
| Adaptadores de modelos (API)    | Vercel AI SDK                                                                       | avaliar             |
| MCP (cliente e ponte)           | SDK oficial `@modelcontextprotocol/sdk`                                             | decidido            |
| Validação de esquema            | Zod + Ajv (JSON Schema)                                                             | decidido            |
| Agendamento de rotinas          | Croner                                                                              | avaliar             |
| UI                              | shadcn/ui + Tailwind                                                                | avaliar             |
| PWA                             | `vite-plugin-pwa`                                                                   | decidido            |
| Editor de mensagem              | Tiptap                                                                              | avaliar             |
| Navegador do agente             | playwright-go (driver embutido) + Chromium instalado por `runner browser-install`   | decidido (passo 10) |
| Desktop do agente (ver ao vivo) | macOS nativo: CoreGraphics/AppKit via cgo e `/usr/sbin/screencapture` para a imagem | decidido (passo 10) |
| WebSocket no Go                 | `coder/websocket`                                                                   | avaliar             |

A avaliação de cada "avaliar" vira um ADR curto quando chegarmos na peça.

## 9. Segurança da exposição pública

Com domínio público, não há rede privada protegendo nada:

- Toda rota exige sessão, exceto login, pareamento do runner e webhooks assinados.
- Limite de taxa em login, pareamento e webhooks.
- O canal do runner autentica pelo token no primeiro quadro; sem ele, fecha em 10 s.
- Cadastro fechado: só por convite.

## 8. Princípios

1. Uma execução é uma linha e um transcript somente-anexar.
2. Cada portão entre "precisa de um agente" e "o agente fez" é registrado e medido.
3. "Feito" é um veredito, não a ausência de erro.
4. A segurança é código, nunca prompt.
5. Esperar é estado, não mensagem no chat.
