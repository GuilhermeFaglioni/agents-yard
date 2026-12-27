# Landing page do Agents Yard

## Decisões do dono (22/12/2026)
- Nome: Agents Yard, definitivo.
- Público: dono de negócio pequeno, não técnico.
- Ação principal: instalar o alpha (27/12/2026; antes, entrar na lista de espera).
- Oferta: só no computador da pessoa. Não prometer nuvem.
- Idiomas: PT-BR e EN-US no lançamento.
- Visual: linha de transporte, produto como herói e cinematográfico.
- Momento de scroll: um pedido vira entrega.

## Landing atual: mistura das aberturas 1 e 3 (22/12/2026)
`landing.html` (fonte: `src/landing.ts`, telas em `src/telas.ts`). Nada fica preso ao scroll: cada cena roda sozinha quando aparece na tela e o botão "Pausar" para todas.

1. Abertura: os cursores montam a página, ela recebe um pedido, três agentes executam e o visitante aprova.
2. O que sobra: a lista de tarefas cai de 7 para 1.
3. Computadores: seis telas; dá para assumir o controle.
4. Controle: aprovar ou negar conforme o risco; os dois finais.
5. Noite e manhã: comparação arrastável.
6. Resultado: post e conversa (exemplo fictício).
7. Monte a sua equipe.
8. Perguntas sobre o alpha.
9. Instalar o alpha: a frase para colar no Claude Code.

Os textos só prometem o que o produto faz hoje. A Ana Bikes é um exemplo fictício: não apresentar como cliente real nem
criar depoimento, número de resultado, vaga ou prazo.
Conferir: `node design/landing/src/conferir-landing.mjs http://localhost:4321/landing.html <pasta existente> [en] [reduced] [safari]`.
