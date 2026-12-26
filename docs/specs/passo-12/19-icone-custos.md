# Passo 12 · Fatia 19 — Ícone da tela de Custos no padrão do redesign (GUI-37)

## Objetivo

A tela de Custos ainda usa o glifo de texto `¤` como ícone em três lugares, fora do conjunto lucide adotado
no redesign (GUI-35). Trocar pelo mesmo ícone lucide nos três, sem mudar texto, layout nem comportamento.

## Decisões (autonomia delegada pelo dono)

- Ícone: `Coins` do `lucide-react` (já é dependência da web). Lê como "dinheiro gasto" sem depender de moeda
  (o app mostra USD, mas o ícone não fixa símbolo de moeda).
- Tamanhos iguais aos vizinhos: 16 px no cabeçalho da página e no item da lateral (como Rotinas e Arquivos),
  30 px no estado vazio (como Arquivos). A cor vem de `currentColor`, então segue os temas claro e escuro
  sem CSS novo.
- Continua decorativo (`aria-hidden`): o nome acessível do item da lateral segue sendo o texto "Custos".

## Requisitos

- R1: Nenhum `¤` renderizado como ícone na tela de Custos nem no item Custos da lateral.
- R2: Os três lugares usam o mesmo ícone lucide, oculto para leitores de tela.

## Critérios de aceite

- A1: O cabeçalho da página de Custos mostra um ícone SVG (lucide) antes do título, sem o texto `¤`.
- A2: O estado vazio de Custos mostra um ícone SVG (lucide), sem o texto `¤`.
- A3: O item Custos da lateral mostra um ícone SVG (lucide), sem o texto `¤`, e o link mantém o nome
  acessível "Custos".
- A4 (visual, conferido pelos prints do workflow manual): o ícone fica na mesma linha do título e centralizado
  no estado vazio. O preflight do Tailwind deixa todo `svg` em bloco, o que jogava o ícone para uma linha
  própria no cabeçalho e para a esquerda no estado vazio; a correção em `shell.css` vale também para Arquivos,
  que tinha o mesmo defeito.

## Fora de escopo

- Outros glifos de texto que sobraram do redesign (`☀` em Meu dia na lateral, `✓` no estado vazio de
  Tarefas, `⌕` da busca de Configurações). Ficam anotados no handoff.
