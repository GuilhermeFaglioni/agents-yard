# Passo 12 · Fatia 20 — Ícones que ainda eram texto (GUI-42)

## Objetivo

O DESIGN.md manda usar lucide com `aria-hidden` ao lado do rótulo e nunca glifo Unicode como ícone. Depois da
GUI-37 (Custos, `¤`), ainda sobravam glifos de texto como ícone: `☀` no item Meu dia da lateral, `✓` no estado
vazio de Tarefas, `⌕` na busca de conectores em Configurações (via `::before`) e, na tela de Custos, `⚠` no
título do aviso de orçamento e `– ✓ ↗ ! ✕` no estado de orçamento de cada agente.

## Decisões (autonomia delegada pelo dono)

- Ícones lucide: `Sun` (Meu dia), `CircleCheck` (estado vazio de Tarefas), `Search` (busca), `TriangleAlert`
  (aviso de orçamento) e, por estado de orçamento, `Minus` (sem orçamento), `Check` (ok), `TrendingUp`
  (projeção acima), `CircleAlert` (alerta) e `X` (estourado).
- Tamanhos iguais aos vizinhos: 16 px na lateral e na busca, 30 px no estado vazio (como Arquivos e Custos),
  14 px nos estados de orçamento (texto pequeno da tabela). Cor por `currentColor`, então segue os temas.
- Ficam como estão, por serem sinalização tipográfica do próprio sistema "A Linha" e não ícones de ação: as
  marcas de 8 px dentro do selo do avatar (`!`, `✓`, `✕`, `z` em `avatar.css` e `shell.css`) e o marcador `▸`
  do resumo de atividade. Anotados no handoff como candidatos, se o dono quiser.

## Requisitos

- R1: nenhum dos glifos acima aparece como ícone; no lugar, um SVG lucide oculto para leitores de tela.
- R2: textos, nomes acessíveis e comportamento não mudam.

## Critérios de aceite

- A1: o item Meu dia da lateral mostra um ícone lucide, sem `☀`, e mantém o nome acessível.
- A2: o estado vazio de Tarefas mostra um ícone lucide no lugar do `✓`.
- A3: a busca de conectores mostra um ícone lucide dentro de `.ay-search`, e o CSS não tem mais o `⌕`.
- A4: o aviso de orçamento e o estado de cada agente em Custos usam ícones lucide, sem `⚠ ✓ ↗ ✕`.
- A5 (visual, prints do workflow manual em claro e escuro, desktop e celular): ícones alinhados ao texto.
