# Passo 11 · Fatia 5 — Guarda contra URL inventada (GUI-13)

## Objetivo

A regra "Nunca abra um site diferente do pedido" em `WORK_RULES` depende do modelo e não tem teste de
comportamento (spec 04, A5). Esta fatia acrescenta uma guarda determinística no gateway: quando o agente
pede aprovação para abrir um endereço que a pessoa não escreveu, o cartão de aprovação avisa com clareza,
em vez de parecer um pedido normal. A falha vira aviso visível, nunca silêncio.

## Por que no gateway

Toda abertura de site fora do sandbox passa por aprovação: `Bash` com `dangerouslyDisableSandbox: true`
(ex.: `open https://...`) e `browser_navigate` via `yard_request_approval`. O gateway já grava `reason` e
`risk` no cartão (passo 12 · 03). Basta comparar o host pedido com o texto que a pessoa escreveu.

## Fora de escopo

Bloquear a abertura (a pessoa ainda decide); hosts em comandos que rodam dentro do sandbox (sem
aprovação, não abrem nada fora); validação com modelo e sandbox reais (exige runner e provedor, não
disponíveis neste ambiente; segue como pendência na issue).

## Requisitos

- R1: `extractHosts(texto)` devolve os hostnames (minúsculos, sem `www.` inicial) das URLs `http(s)://`
  do texto, sem repetição. `unmentionedHosts(hosts, fontes)` devolve os hosts que não aparecem, sem
  diferença de maiúsculas, em nenhuma fonte (um host conta como citado se ele ou `www.` + ele aparece).
- R2: as fontes de um run são: o corpo da mensagem gatilho, o título e a descrição da tarefa do run (se
  houver) e as últimas 20 mensagens de pessoas (`authorKind = 'member'`) do canal do run.
- R3: aprovação de `Bash` cujo comando cita host não presente nas fontes grava `risk = 'high'` e
  `reason` começando por `Endereço não informado pela pessoa: <hosts>. Confira antes de aprovar.`,
  seguido do motivo da avaliação. Sem host desconhecido, nada muda.
- R4: aprovação de `browser_navigate` com host não presente nas fontes grava `risk = 'high'` e
  `reason = 'Endereço não informado pela pessoa: <host>. Confira antes de aprovar.'`. Com host citado,
  `risk` e `reason` seguem nulos, como hoje.

## Casos de borda

`https://WWW.Exemplo.com/x` e o texto "exemplo.com" contam como o mesmo host; texto sem URL não gera
aviso; um comando com dois hosts, um citado e outro não, lista só o não citado.

## Critérios de aceite

- A1 (R1, engine): `extractHosts` e `unmentionedHosts` cobrem maiúsculas, `www.`, repetição e texto sem URL.
- A2 (R2, R3, engine): `open https://outro-site.com` com gatilho "abra exemplo.com" gera aprovação com
  `risk = 'high'` e o aviso no `reason`; com gatilho "abra https://exemplo.com" e comando para
  `exemplo.com`, o `reason` é o da avaliação, sem aviso.
- A3 (R2, R4, engine): `browser_navigate` para host não citado grava o aviso e `risk = 'high'`; para host
  citado numa mensagem anterior da pessoa no canal, `risk` e `reason` ficam nulos.
- A4 (R3, R4): o aviso chega no `ApprovalDTO` publicado (o cartão web já mostra `reason` e `risk`).

## Seams

`packages/engine/src/gateway/url-guard.ts` (novo, puro), `gateway.ts` (inserção de aprovações em
`permission` e `requestScreenApproval`), testes em `url-guard.test.ts`, `gateway.test.ts`, `screen.test.ts`.

## Ordem de trabalho (TDD)

Commit `docs:` desta spec, `test:` com A1 a A4 em vermelho, `feat:` com a guarda.
