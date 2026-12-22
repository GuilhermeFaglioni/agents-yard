# Fatia 04 — Interface do time (web)

**Dono:** front-end (Claude Sonnet 5.5). **Depende de:** contratos §6/§7 (pode começar com mocks; integra
com 03). **Branch:** `passo-3-04-web`.

## Requisitos

- **R1** Página `/agents` e painel de criar/editar (§7), usando shadcn e os tokens/AgentAvatar de `packages/ui`.
- **R2** Criar canal pela barra lateral; painel "Configurar canal" (tópico, membros, chefe, opção).
- **R3** Conversa: mensagem `system`; selos "como chefe" e "chamado por @x" no bloco da execução.
- **R4** Autocomplete de `@` no composer (agentes membros; teclado: ↑ ↓ Enter Esc).
- **R5** Eventos `channel.*`/`agent.*` atualizam o cache do TanStack Query sem recarregar.
- **R6** i18n PT-BR/EN-US; layout funcional em 360 px.

## Critérios de aceite

- **A1** Testes de componente: formulário de agente valida handle e mostra erro 409; bot sem "Apagar".
- **A2** Painel do canal: escolher chefe só entre agentes membros; desligar/ligar opção chama PATCH.
- **A3** Redutor: `channel.updated`, `channel.members`, `agent.updated`, `agent.deleted` aplicados.
- **A4** Mensagem `system` e selos renderizados; autocomplete insere `@handle ` e navega por teclado.

## Verificação

`bun run typecheck && bun run lint && bun run test`; verificação visual pelo orquestrador.
