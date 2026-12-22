# Passo 12 · Fatia 10 — Linha do tempo ao vivo do trabalho do agente (GUI-25)

## Objetivo

Quem acompanha uma run vê, em tempo real, cada passo do agente: ferramentas chamadas (nome e entrada
resumida), arquivos tocados, comandos e o resultado de cada um, erros, e o texto sendo escrito. Passos
novos entram com animação curta, a run que ainda não produziu nada mostra um esqueleto, e passos antigos
colapsam. A mesma linha do tempo mostra o log completo da falha de run ("Ver log").

Critério de pronto da issue: sem salto de layout durante o streaming; o log da falha usa a mesma linha
do tempo; teste com run longa.

## Fora de escopo

- Mudança no servidor, no engine ou no protocolo: os eventos que a fatia precisa já existem
  (`run.step` com `tool_call`/`tool_result`/passos especiais e `run.delta` com o texto). Nenhum polling.
- Painel "Atividade" da tarefa (`TaskActivity`): continua com a lista resumida `StepsList` ("N passos"),
  que é histórico, não acompanhamento ao vivo.
- Virtualização da lista de mensagens do canal (a fatia limita o que cada run renderiza).
- Mostrar a saída inteira de cada ferramenta ao vivo: o passo `tool_result` traz só a primeira linha
  (`formatStepSummary`), e é ela que aparece.

## Dependência: PR #4 (GUI-33)

O PR #4, ainda sem merge nesta base, acrescenta `transcript` ao `GET /runs/:id/log`
(`{ attempt, endedAt, text, tools: { name, input, ok, output }[] }[]`). Esta fatia declara o mesmo tipo
como campo **opcional** de `RunLogDTO` (`RunLogTurnDTO`, mesmo formato) e já o converte em itens da
linha do tempo. Sem o PR, "Ver log" monta a linha do tempo com o que a base tem: os passos visíveis da
run já carregados no canal (ferramentas, arquivos, comandos com resultado) e os passos de erro do log.
Com o PR, a transcrição (texto e ferramentas com entrada e saída) substitui os passos do canal.
No merge, o conflito esperado é só na declaração do tipo e no corpo de `RunFailureActions`.

## Decisões de produto e design

- **Nível de visibilidade.** Já existe: `followUp` da tarefa (`live`, `checkups`, `result_only`), que
  herda `defaultFollowUp` do agente na criação. A linha do tempo respeita o modo efetivo que `rows.ts` já
  calcula: ao vivo mostra a linha do tempo no canal; check-ups e só resultado não mostram passos no canal
  (só resultado, cartões e erro), e os passos continuam inteiros nos detalhes da tarefa. Runs de conversa
  (sem tarefa) são sempre ao vivo: a pessoa está na conversa, e `defaultFollowUp` é o padrão de tarefas.
- **Colapso.** Mostra os últimos `TIMELINE_VISIBLE = 8` passos; acima deles, um botão
  "Mostrar N passos anteriores" (`aria-expanded`). Quando a run termina, a linha do tempo fecha em
  "N passos" (botão com `aria-expanded="false"`), como a lista antiga fazia.
- **Sem salto de layout.** Cada passo é uma linha de altura fixa (`--ay-tl-row`, 28 px): rótulo e
  resultado na mesma linha, com reticências; o ícone de estado ocupa uma caixa fixa (o spinner vira ✓/✗
  sem mudar de tamanho). O resultado chega na mesma linha da chamada. Com mais de 8 passos, a altura
  fica constante: entra o novo, sai o mais antigo, e o botão ocupa uma linha.
- **Esqueleto.** Run em fila ou rodando sem nada visível renderiza o bloco da run (avatar, nome) com a
  linha do tempo em esqueleto: uma linha de altura de passo e o status "X está trabalhando…". O
  primeiro passo ocupa o lugar do esqueleto no mesmo bloco.
- **Motion.** Só o passo mais novo que chegou depois da montagem, com a run ao vivo, anima
  (`ay-tl-in`: opacidade e 4 px, `--ay-dur` 160 ms, `--ay-ease-out`). Abrir o log, recarregar ou
  expandir passos anteriores não anima nada. `prefers-reduced-motion: reduce` desliga a entrada, o
  pulso do esqueleto e o spinner.
- **Acessibilidade.** A lista fica com `aria-live="off"` (já está dentro do `role="log"` do canal) e uma
  única linha `role="status"` só para leitor de tela anuncia o passo atual ("Passo 12: Bash: bun test")
  enquanto a run está ao vivo. Botões com `aria-expanded` e `aria-controls`.
- **Classificação dos passos.** `Bash` = comando (`$ comando` e a primeira linha do resultado);
  `Read`, `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, `Glob`, `Grep` = arquivo tocado ("Leu", "Escreveu",
  "Editou", "Buscou" + caminho); demais ferramentas = ferramenta (nome sem o prefixo `mcp__servidor__` e a
  entrada resumida); delegação, mensagem enviada, memória, skill, captura e final mantêm os rótulos de hoje.
- **Texto sendo escrito.** O texto da run continua no corpo do bloco (Markdown); enquanto chega, um
  cursor discreto (`.ay-caret`) marca que está sendo escrito. No log, o texto de cada turno da
  transcrição é um item da linha do tempo.

## Requisitos

- R1 (modelo): `timelineFromSteps(steps)` devolve itens `command`, `file`, `tool` ou `step`, um por
  chamada; o `tool_result` é pareado pela `toolUseId` (sem ela, com a primeira chamada sem par) e põe
  `ok` e `result` (resumo) no item da chamada; resultado sozinho não vira item.
- R2 (modelo): `timelineFromLog(log, steps)` devolve, com `transcript`, para cada turno um item `text`
  (se houver texto) e os itens das ferramentas (entrada resumida, primeira linha da saída); sem
  `transcript`, os itens de `timelineFromSteps(steps)`. Em seguida, um item `error` por passo de erro, ou
  um só com `errorCode`/`errorMessage` se não houver passos de erro.
- R3 (componente): `RunTimeline` renderiza os itens; com mais de 8, mostra os 8 últimos e o botão
  "Mostrar N passos anteriores" (`aria-expanded`, `aria-controls`), que expande todos e vira
  "Ocultar passos anteriores".
- R4 (motion): só o item mais novo, ausente na montagem e com a run ao vivo, recebe a classe `entering`.
- R5 (layout): cada item de passo é uma linha de altura fixa (`--ay-tl-row`) com rótulo e resultado
  na mesma linha; o esqueleto tem a mesma altura; com mais de 8 passos o número de linhas renderizadas
  fica constante.
- R6 (esqueleto): `RunTimeline` com `skeleton` mostra uma linha de esqueleto `aria-hidden` e o status;
  no canal, a run ativa sem nada visível usa o bloco da run com esse esqueleto.
- R7 (ao vivo): no canal, os passos da run vêm dos eventos `run.step` já existentes e aparecem na linha
  do tempo sem recarregar; terminada a run, a linha do tempo fecha em "N passos".
- R8 (acessibilidade): lista com `aria-live="off"` e um `role="status"` só para leitor de tela com o
  passo atual enquanto ao vivo.
- R9 (visibilidade): run de tarefa em `checkups` ou `result_only` não mostra linha do tempo no canal;
  em `live`, mostra.
- R10 (log da falha): "Ver log" renderiza `RunTimeline` (sem animação, sem status ao vivo) com os itens
  de R2, usando os passos da run já no canal; `RunLogDTO.transcript` é opcional.
- R11 (texto): a parte de texto em streaming mostra `.ay-caret` (`aria-hidden`); texto final não.
- R12 (i18n): todo texto novo em PT-BR e EN-US com as mesmas chaves.

## Contratos

```ts
// apps/web/src/chat/timeline.ts
export const TIMELINE_VISIBLE = 8;
export type TimelineItem =
  | { key: string; kind: 'text'; text: string }
  | { key: string; kind: 'command'; command: string; ok: boolean | null; result: string | null }
  | { key: string; kind: 'file'; action: 'read' | 'write' | 'edit' | 'search'; path: string;
      ok: boolean | null; result: string | null }
  | { key: string; kind: 'tool'; name: string; input: string; ok: boolean | null; result: string | null }
  | { key: string; kind: 'step'; line: StepLine }
  | { key: string; kind: 'error'; code: string | null; message: string | null };
export function timelineFromSteps(steps: StepDTO[]): TimelineItem[];
export function timelineFromLog(log: RunLogDTO, steps: StepDTO[]): TimelineItem[];

// apps/web/src/chat/api.ts (mesmo formato do PR #4)
export type RunLogTurnDTO = { attempt: number; endedAt: string | null; text: string;
  tools: { name: string; input: string; ok: boolean | null; output: string | null }[] };
export type RunLogDTO = { …; transcript?: RunLogTurnDTO[] };

// apps/web/src/components/RunTimeline.tsx
<RunTimeline items live skeleton? label? onOpenChannel? collapseWhenDone? />
```

## Critérios de aceite

- A1 (R1): `Bash`, `Read`, `Edit`, `Grep` e uma ferramenta MCP viram `command`, `file` (read/edit/search)
  e `tool` (nome sem prefixo); o resultado pareado por `toolUseId` fica no item da chamada (`ok`, `result`),
  mesmo fora de ordem; passos especiais viram `step`.
- A2 (R2): com `transcript`, o log vira `text` + ferramentas do turno (comando com saída) + `error`;
  sem `transcript`, usa os passos do canal + `error`; sem passos de erro, um `error` com a mensagem da run.
- A3 (R3): 20 itens mostram 8 linhas e "Mostrar 12 passos anteriores" com `aria-expanded="false"`;
  clicar mostra os 20, `aria-expanded="true"` e "Ocultar passos anteriores".
- A4 (R4): ao vivo, um passo que chega depois da montagem é o único com `entering`; os da montagem não;
  sem `live`, nenhum.
- A5 (R5, R12 · run longa): 500 passos ao vivo renderizam 8 linhas (+ o botão); o passo 501 mantém 8
  linhas e só ele anima. Medido também com `apps/web/scripts/measure-timeline.ts`.
- A6 (R5): o CSS dá altura fixa a `.ay-tl-item` e ao esqueleto pela mesma variável `--ay-tl-row`, com
  rótulo em uma linha (reticências), e a entrada usa token de até 300 ms; movimento reduzido desliga
  `entering`, esqueleto e spinner.
- A7 (R6): `skeleton` mostra a linha de esqueleto `aria-hidden` e o status; no canal, run `running` sem
  passos renderiza o bloco da run com o esqueleto (avatar + nome do agente).
- A8 (R7): no canal, `run.step` emitido pelo realtime aparece na linha do tempo da run (chamada e depois
  o resultado na mesma linha), no mesmo bloco onde estava o esqueleto; com a run `done`, a linha do
  tempo vira o botão "N passos" com `aria-expanded="false"`.
- A9 (R8): ao vivo há um `role="status"` com "Passo N: …" do passo atual e a lista tem `aria-live="off"`;
  sem `live` não há status.
- A10 (R9): run de tarefa em `checkups` não mostra a linha do tempo no canal; a mesma em `live` mostra.
- A11 (R10): "Ver log" de run falha mostra, na linha do tempo, os passos da run (comando com resultado)
  e o erro; com `transcript`, mostra o texto e as ferramentas do turno.
- A12 (R11): texto em streaming tem `.ay-caret`; texto final não.
- A13 (R12): as chaves novas existem em PT-BR e EN-US.

## Seams

- Modelo: `apps/web/src/chat/timeline.ts` (teste `chat/timeline.test.ts`).
- Componente: `apps/web/src/components/RunTimeline.tsx` (teste `components/runTimeline.test.tsx`).
- Canal: `apps/web/src/components/MessageList.tsx` via `ChannelView` com `createFakeChat` e `emit`
  (teste `pages/passo12.timeline.test.tsx`); CSS em `apps/web/src/chat.css`.
- Log: `RunFailureActions` em `MessageList.tsx` (teste no mesmo arquivo de página).

## Ordem de trabalho (TDD)

Para cada grupo de critérios: commit `test:` com os testes em vermelho, depois `feat:` que os torna verdes.

## Resultado (17/12/2026)

- Medição (`bun scripts/measure-timeline.tsx 500`, happy-dom): 500 passos → 8 linhas no DOM e nenhuma
  animando na montagem; depois de mais 50 passos, um por vez, seguem 8 linhas e só 1 animando; render
  de cada passo novo com mediana ~3 ms (p95 ~8 ms) neste container.
- Mudança de comportamento: run terminada fecha a linha do tempo e o conteúdo sai do DOM (antes ficava
  num `<details>` fechado, ainda acessível). O teste 6.05 (`passo6.fixweb.test.tsx`) passou a abrir
  "1 passo" antes de seguir o link da DM.
- `.ay-activity` (linha compacta "X está trabalhando…") deixou de ser usada no canal: a run começando
  usa o bloco da run com esqueleto. O CSS antigo ficou (ainda referenciado por `TaskActivity`).
- Não verificado renderizado em navegador real (Chromium não baixa neste ambiente); a altura fixa e o
  colapso foram verificados por teste de CSS e de DOM, não por medição de layout.
