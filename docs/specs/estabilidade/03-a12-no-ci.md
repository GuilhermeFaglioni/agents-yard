# Estabilidade · 03 — A12 do runner vermelho no CI (GUI-69)

## Objetivo

Depois da GUI-40 o job `check` passou a chegar no Go e caiu sempre no
`TestA12TurnSchedulerSerializesOneSessionAndRunsDifferentSessionsInParallel`
("different sessions should overlap"). No container passava.

## Causa (medida, não suposta)

- O CI roda em `ubuntu-latest` = Ubuntu 26.04, onde `mkdir`, `ls`, `wc` etc. são do uutils (Rust),
  versão 0.10.0 (`ls --version` no runner do GitHub). Local é Ubuntu 24.04 com GNU coreutils.
- O CLI falso do A12 era um script `sh` que usava `mkdir "$ACTIVE_DIR"` como trava: quem não conseguia
  criar a pasta registrava "overlap". No uutils 0.10 o `mkdir` não é atômico: dois processos que chamam
  `mkdir` na mesma pasta ao mesmo tempo podem os dois receber sucesso. Medido: 70 de 400 pares
  simultâneos com o uutils 0.10, 0 de 400 com GNU e com o uutils 0.13.
- No A12 os dois turnos "PARALLEL" nascem juntos, então o par caía nessa corrida e ninguém registrava
  sobreposição, embora o encontro (barreira) provasse que os dois rodaram ao mesmo tempo. O traço no CI
  mostrou os dois processos com a trava "na mão" depois do encontro, 5 de 5 vezes.
- O agendador estava certo. O defeito era do instrumento de medida, e ele também deixava a metade
  "mesma sessão em série" menos confiável no CI (a mesma trava é que acusaria a sobreposição).

## Requisitos

- R1: o CLI falso do A12 não depende de ferramenta externa do sistema para a trava, o encontro ou a
  contagem. É o próprio binário de teste (`TestA12FakeClaudeProcess`), chamado por um script que só faz
  `exec`; a trava é `os.Mkdir` (mkdir(2), `EEXIST`), o encontro usa `os.ReadDir`.
- R2: mantém tudo da GUI-38: marca `A12-SAME`/`A12-PARALLEL` no prompt, paralelismo provado por encontro,
  teto de 60 s só contra processo órfão.
- R3: em falha o teste mostra o que o CLI falso viu (pid, modo, se pegou a trava, se encontrou o outro).
- Fora de escopo: mudar agendador, `go test` global ou a imagem do CI; retry ou skip.

## Critérios de aceite

- A1: 50 de 50 com `-count=50 -race`; 20 de 20 com `-cpu 1`.
- A2: passa com o uutils 0.10 no PATH, onde o teste antigo falha sempre.
- A3: com as duas camadas de série desligadas (fila por sessão no `turnManager` e `sessionTurnLock`),
  o teste falha em "same session overlapped".
- A4: job `check` do CI verde no PR.
