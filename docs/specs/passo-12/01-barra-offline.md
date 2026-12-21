# Passo 12 · Fatia 1 — Barra offline do canal

## Objetivo

A barra "agente offline" do canal fica igual ao wireframe 05 (estados do chat): o texto usa o termo do
produto ("computador", não "máquina") e a barra oferece "Ver agente", que abre o agente no painel de
Agentes. Hoje a chave `offlineSee` existe nas traduções mas nunca é renderizada.

## Por que esta superfície

É a menor lacuna verificável no chat com ganho direto: o usuário vê o problema e não tem caminho para
resolvê-lo a partir da barra. Estado vazio e de erro do canal já batem com o wireframe, e reexecutar
um run que falhou exige API nova, o que fica fora desta fatia.

## Fora de escopo

Reexecutar run falho ("Tentar de novo" da falha, que precisa de API), a ação "Ver log", a barra de
falha de tarefa e o composer offline. Mudanças de backend.

## Requisitos

- R1: a barra mostra `offlineBar` com o termo "computador" nos dois idiomas (PT-BR: "até o computador
  reconectar"; EN-US: "until the computer reconnects").
- R2: a barra tem um botão `offlineSee` ("Ver agente" / "See agent") ao lado do texto. O botão leva ao
  agente com handle do primeiro agente offline, na aba Agentes, usando a mesma navegação de `ChannelPage`
  (`navigate({ to: '/agents', search: { tab: 'agents', id } })`).
- R3: sem agentes offline, a barra não aparece e o botão também não.

## Critérios de aceite

- A1 (R1, web): com um agente offline, a barra mostra o texto com "computador reconectar" e não mostra "máquina".
- A2 (R2, web): a barra tem um botão com nome "Ver agente" (EN-US: "See agent" no teste em inglês, via `T()`).
- A3 (R3, web): sem run offline, não há role `status` com o botão "Ver agente".

## Seams

`apps/web/src/pages/channelView.test.tsx` (mesmo arquivo do teste de barra offline existente),
`apps/web/src/pages/ChannelPage.tsx` (barra) e `apps/web/src/i18n/index.ts` (chaves nos dois idiomas).
Sem mudança de backend. Não copiar código de `agentes-chat/`.

## Ordem de trabalho (TDD)

Um commit `test:` com os três critérios (vermelho), depois `feat:` mínimo que os torna verdes.
