# Fatia 05 — Web: passos, aprovação e pergunta no chat

**Dono:** frontend (Claude Sonnet 5.5). **Depende de:** contratos §7–§8 (começa contra fakes).
**Branch:** `passo-2-05-web`.

## Referências

`design/design-system.md` (§8.1 estados do avatar; §8.2: aprovação sempre como cartão, impedimento com
saídas, ação principal ao alcance do polegar), `design/explorations/22-chat-desktop.html` (passos e cartão de
aprovação), `23-chat-mobile-pwa.html`. Passo 1 `05-web-chat.md` R6 (a execução é a mensagem em formação).

## Requisitos

- **R1** Linhas de uma execução (atualiza `buildRows`): mensagens com `runId` postadas **antes** do fim da
  execução (texto do agente ao pausar em `waiting_*`) são linhas próprias (`key = m.id`); enquanto a execução
  não é terminal (`queued|running|waiting_*`), existe uma linha viva (`key = run:<id>`) depois delas; quando a
  execução é `done`, a **última** mensagem dela assume `key = run:<id>` (a linha viva vira ela) e as
  anteriores ficam com `m.id`. Nunca duas linhas com a mesma key.
- **R2** Redutor: `waiting_*` com rank próprio entre `running` e terminal; transição `waiting_* → queued →
  running` permitida (retomada); `loaded` não força `waiting_*` para `done` mesmo havendo mensagem com o
  `runId`; `RunDTO.status` com os dois estados novos.
- **R3** Passos ao vivo na linha viva/final da execução: lista compacta (`summary`, ícone por ferramenta,
  ✓/✗), aberta enquanto roda, recolhida ("N passos") depois. Fonte: `run.step` (por `step.channelId`) e
  `steps` do GET; `loaded` e `channelStore` passam a carregar `steps`, `approvals`, `questions`.
- **R4** Cartão de aprovação na linha da execução: título, detalhe em mono, **Aprovar**/**Negar**; 403 →
  "Você não pode decidir esta aprovação"; 409 → cartão atualizado com o estado real; decidido mostra resultado
  e quem; expirado mostra "expirou".
- **R5** Cartão de pergunta: pergunta, botões das opções (se houver) e campo livre; 409 idem; respondida
  mostra resposta e quem.
- **R6** Avatar `waiting` em `waiting_*` (rótulo traduzido).
- **R7** Celular: botões dos cartões com alvo ≥ 44 px e na parte de baixo do cartão. Textos pt-BR e en-US.

## Critérios de aceite

- **A1** Redutor: `run.step` em sequência acumula sem duplicar (`runId`+`seq`); `loaded` mescla com os ao vivo.
- **A2** Redutor: `approval.updated` monotônico (pending < approved|denied|expired); `question.updated` idem.
- **A3** Redutor: `running → waiting_approval → queued → running → done` aceito; `loaded` com mensagem do
  `runId` e status `waiting_input` mantém `waiting_input`.
- **A4** `buildRows`: execução que pausou (mensagem intermediária) e retomou → linha da mensagem
  intermediária (`m.id`) + linha viva (`run:<id>`); ao `done` com 2ª mensagem → `m.id` da 1ª + `run:<id>` na
  2ª; keys únicas em todos os momentos.
- **A5** Mapa de estado: `waiting_approval`/`waiting_input` → `waiting`.
- **A6** Componente (renderToString): cartão de aprovação pendente tem os dois botões; decidido mostra quem;
  expirado mostra "expirou"; pergunta com opções mostra os botões.
- **A7** Ação de decidir: 403 vira mensagem; 409 atualiza o estado do cartão (store com api falsa).

## Verificação do orquestrador (manual)

- **M1** Telas comparadas com 22 e 23 (desktop e 390 px).

## Verificação

`bun run typecheck`, `bun run lint`, `bun run test`, `bun run build`.
