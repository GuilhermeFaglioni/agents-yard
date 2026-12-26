---

version: 1
slug: "src-main-tsx"
primary_target: "src/main.tsx"
related_targets: []
---

# Surface brief — apps/web (app inteiro, redesign do zero, GUI-35)

Escopo: casca (shell, navegação), canal com mensagens e barra offline, cartão de aprovação, aba Objetivos. Modo: Operate. Público: qualquer pessoa, no desktop e no celular (PWA). Tarefa: ver o que está em andamento, entregue ou travado e agir só quando importa.
Rolagem de conceito degradada (serviço de roll inacessível, sem desafiantes); atribuição 3 da lista própria, aplicada. Dono delegou a decisão.

## Direction contract

THESIS: Terminar é o produto, então o trabalho é desenhado como uma linha de transporte: paradas ao longo do caminho e só dois terminais válidos, Entregue (verificado) ou Impedimento (escalado). Recusa o padrão "Slack escuro com acento terracota e vidro".
OWN-WORLD: sinalização e mapas de linha (esmalte azul-profundo na lateral, papel azul-gelo no conteúdo, amarelo-sinal "você está aqui", cada time é uma linha de cor). Tipografia: Atkinson Hyperlegible Next (legibilidade para quem nunca usou agentes) e Geist Mono só para dados. Cantos 6 a 10px, esmalte chapado, sem vidro nem gradiente.
STORY: a pessoa abre e entende em segundos quem trabalha, onde está cada coisa (parada atual) e o que espera por ela (sinal amarelo/vermelho); aprova com diretório, motivo e risco visíveis; acompanha objetivos como linha com paradas e terminal.
FIRST VIEWPORT: desktop 1440: lateral esmalte 248px (marca, busca, canais, agentes com estado, times como linhas de cor), cabeçalho do canal 56px com título e ação "Nova tarefa", mensagens em coluna 760px sem balões, cartão de aprovação inline com risco como sinal, compositor fixo embaixo. Celular: lateral vira gaveta, cabeçalho compacto, compositor colado.
FORM: lista própria de sete, candidato 3 (linha de transporte/wayfinding); seed: 88cfa97cfa5500da. Assinatura: a "linha de paradas" (objetivos e progresso; nome do tipo .ay-line) e o sinal de risco na aprovação. Movimento: o marcador desliza entre paradas (160-240ms, ease-out expo), sinal pulsa uma vez ao chegar; reduced-motion remove.
FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
