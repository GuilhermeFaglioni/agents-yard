# Estabilidade · 01 — Dois testes lentos (GUI-16)

## Objetivo

Dois testes falham por tempo em máquinas lentas e escondem falhas novas:

- engine `A7: inicia sessão nova quando memória, times, skills ou ferramentas mudam` roda cinco
  cenários, cada um com um banco PGlite próprio, dentro de um único teste. Medido neste container:
  6,4 s, acima do limite padrão de 5 s.
- web `Toast > aparece em região de status (não bloqueia) e some sozinho` espera um temporizador real
  de 30 ms com `waitFor` (limite de 1 s). Sob carga da suíte inteira, o limite estoura.

## Fora de escopo

Mudar o limite global de tempo do `bun test`, o comportamento do `ToastProvider` ou do `executeRun`.

## Requisitos

- R1: cada cenário do A7 roda como um teste próprio (`it.each`), com o mesmo cérebro falso, as mesmas
  mudanças e as mesmas asserções de hoje. Cada cenário fica bem abaixo de 5 s.
- R2: o teste do Toast usa relógio falso (`jest.useFakeTimers`) e avança exatamente a duração do toast,
  sem esperar tempo real. O relógio real volta no fim do teste, mesmo se ele falhar.

## Critérios de aceite

- A1 (R1, engine): `bun test src/execute-run.test.ts -t "A7: inicia sessão nova"` passa com o limite
  padrão, com cinco testes, um por cenário.
- A2 (R2, web): o teste do Toast passa sem `waitFor` e sem tempo real, também dentro da suíte web inteira.
- A3: as suítes completas de engine e web não têm falha de tempo nesses dois testes.
