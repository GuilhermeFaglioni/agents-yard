# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Qualquer pessoa, com visão de produto pago no futuro. Hoje: o dono (Guilherme) e um time pequeno. A pessoa configura os próprios agentes e objetivos, acompanha o trabalho no desktop e no celular (PWA) e entra só quando há impedimento real, aprovação ou algo sensível. Como o público pode ser quem nunca usou agentes de IA, a linguagem e o primeiro uso precisam dispensar vocabulário técnico.

## Product Purpose
Plataforma self-hosted, estilo Slack, onde pessoas e times de agentes de IA conversam, recebem tarefas, colaboram e entregam de verdade (código, conteúdo, atendimento, operação pessoal). Existe para atacar a dor principal: agentes que travam ou não terminam. Sucesso é um pedido virar uma entrega verificável ou um impedimento escalado com clareza, nunca silêncio. Cena de sucesso: vários times trabalhando em paralelo (dev, conteúdo e redes, atendimento pelo WhatsApp, pessoal).

## Positioning
Duas coisas que um Slack com bots não faz, juntas:
1. O trabalho termina de verdade: só há dois finais válidos, critério de aceite cumprido e verificável, ou impedimento escalado com clareza. "Respondi" não é terminar.
2. Cada agente tem computador próprio (navegador e desktop), e a pessoa vê a tela dele e pode assumir o controle.

## Operating Context
Chat como interface central: canais, threads, DMs, tarefas com responsáveis (pessoas ou agentes). Quem responde: @menção explícita, senão um agente "chefe" decide. Gatilhos: pedido de pessoa, de outro agente, rotinas agendadas, webhooks e eventos do app. Autonomia livre por padrão, com aprovação humana só no que é sensível. Visibilidade configurável: passo a passo ao vivo, check-ups periódicos ou só o resultado. Escala-alvo de cerca de 10 agentes simultâneos. Começa num MacBook e migra para Linux. Acesso remoto por Cloudflare Tunnel.

## Capabilities and Constraints
- Só self-host; sem app nativo (apenas PWA); sem Drive, e-mail ou importação de outros apps.
- Idiomas: PT-BR e EN-US, todo texto novo nos dois.
- Stack existente: React, Vite, TanStack Router e Query na web; Bun e Hono no servidor; Go no runner; PostgreSQL com pgvector.
- Vocabulário do produto: agente, time, canal, tarefa, rotina, regra, memória, skill, objetivo, aprovação, impedimento, runner/computador do agente.
- Aprovação mostra diretório, motivo e risco (baixo, médio, alto).

## Brand Commitments
Nome "Agents Yard" é provisório: manter por enquanto, aceitar mudar. Nenhum logotipo, paleta ou voz confirmados como compromisso. O dono autorizou redesenhar a interface completamente do zero; o visual atual e `docs/design/` são evidência e anti-referência, não restrição.

## Evidence on Hand
`docs/produto.md`, `docs/arquitetura.md`, `docs/design/` (wireframes e instruções), `design/` (design system antigo e 27 explorações HTML), telas existentes em `apps/web/src`. Não há depoimentos, métricas nem material de marca real; não fabricar.

## Product Principles
1. Terminar é o produto: toda tela deixa claro se o trabalho está em andamento, entregue ou travado, e quem precisa agir.
2. O humano é chamado só quando importa, e o pedido chega com contexto suficiente para decidir sem abrir mais nada.
3. Ver o agente trabalhar gera confiança: o que ele faz, em que computador, com que risco.
4. Quem nunca usou agentes entende sem manual; quem usa todo dia opera sem atrito.
5. Pessoas e agentes dividem o mesmo espaço: nenhum dos dois é cidadão de segunda classe.

## Accessibility & Inclusion
Nenhum padrão formal exigido pelo dono. Premissa de trabalho (inferida, não confirmada): contraste legível, foco visível, uso completo por teclado, movimento reduzido respeitado e PT-BR e EN-US.
