# Estabilidade · 02 — Dois testes Go do runner que oscilam (GUI-38)

## Objetivo

Dois testes do runner (de 20/11) falham de vez em quando sem que o código mude:

- `TestA12TurnScheduler…`: a metade "sessões diferentes rodam em paralelo" só passa se os dois processos do
  CLI falso se cruzarem dentro de um `sleep 0.25`. Em máquina lenta (CI), o segundo processo pode nascer
  depois que o primeiro já terminou, e o teste acusa falta de paralelismo que não existe.
- `TestA6BridgeCloseRemovesConfigAndClosesPort`: depois de fechar a ponte MCP, o teste disca o endereço
  antigo. Como a porta é efêmera, outro teste do mesmo pacote pode tê-la reaberto, e a discagem conecta.

## Fora de escopo

Mudar o agendador de turnos, a ponte MCP ou o tempo-limite global do `go test`.

## Requisitos

- R1: A12 prova o paralelismo com um encontro (barreira) entre os dois processos, não com a duração de um
  `sleep`: cada processo marca que começou e só termina depois de ver a marca do outro. Se o agendador
  serializasse sessões diferentes, o primeiro processo nunca veria o segundo e o teste falharia pelo
  tempo-limite de leitura (teto, não medida).
- R2: A12 continua provando que a mesma sessão não se sobrepõe, como hoje.
- R4: só os turnos do A12 entram na trava e no encontro, reconhecidos por uma marca no prompt. No 1º CI do
  PR um processo de fora (que herda `CLAUDE_BIN` do ambiente) entrou no encontro e liberou o primeiro turno
  cedo demais; a marca fecha essa porta.
- R5: `close()` da ponte fecha o listener ao voltar. `http.Server.Close` só fecha listeners que o `Serve` já
  registrou; se a goroutine do `Serve` ainda não rodou, a porta ficava aberta (o 1º CI do PR pegou isso).
- R3: A6 prova que a porta fechou olhando o próprio listener da ponte (`Accept` devolve `net.ErrClosed`),
  sem discar um número de porta que o sistema pode reaproveitar.

## Critérios de aceite

- A1: A12 passa 20 de 20 vezes com `-count=20`, também com `-cpu 1` e sob `-race`.
- A2: A6 passa 20 de 20 vezes com `-count=20` rodando o pacote inteiro, e falha se `close()` não fechar o
  listener.
