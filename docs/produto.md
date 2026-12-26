# Agents Yard — Definição de produto

> Nome provisório. Documento vivo: define **o quê e para quem**, sem stack nem arquitetura.
> Referência de estudo (nunca cópia): `agentes-chat/` (AGPL-3.0).

## 1. Visão

Uma plataforma estilo Slack, self-hosted, onde pessoas e times de agentes de IA trabalham juntos:
conversam, recebem tarefas, colaboram entre si e **entregam de verdade** — código, conteúdo,
atendimento, operação pessoal — com o humano escalado só quando há impedimento real ou algo sensível.

## 2. Para quem

- **Agora:** o dono (Guilherme) e um time pequeno.
- **Depois (talvez):** produto pago. Decisões não devem fechar essa porta, mas não otimizamos para ela.
- **Hospedagem:** só self-host. Começa num MacBook, migra para uma máquina Linux.

## 3. Dor principal

Agentes que **travam ou não terminam**, especialmente em desenvolvimento. O produto existe para que
um pedido vire uma entrega verificável ou um impedimento escalado com clareza — nunca silêncio.

## 4. Cena de sucesso

Vários times de agentes trabalhando em paralelo:

- **Dev:** pega tarefa, codifica, abre PR, acompanha até o critério de aceite.
- **Conteúdo e redes:** produz Reels e carrosséis, publica e gerencia redes sociais.
- **Atendimento:** responde e acompanha clientes, inclusive pelo WhatsApp (via WhatsMiau).
- **Pessoal:** agenda, financeiro, rotina.

## 5. Conceitos do produto

### Espaço de conversa

- **Chat é a interface central:** canais, threads e DMs.
- **Pessoas conversam entre si** no mesmo espaço que os agentes.
- **Tarefas** com responsáveis, que podem ser pessoas ou agentes, ligadas às conversas.

### Agentes

- **Identidade persistente:** nome, papel, instruções, modelo, ferramentas, conectores e orçamento.
- **Evoluem sozinhos:** criam memória, skills e regras proativamente para ajustar o próprio comportamento.
- **Quem pensa:** plano de assinatura ou API. Inicialmente Claude, Codex, Antigravity, DeepSeek,
  OpenCode e OpenRouter.
- **Computador próprio, configurável:** cada agente roda numa máquina conectada, com isolamento por
  usuário do sistema para paralelismo seguro na mesma máquina.
- **Escala-alvo:** cerca de 10 agentes simultâneos, podendo crescer.

### Quem responde

1. **@menção explícita** direciona.
2. Sem menção, um **agente "chefe"** assume e decide para quem repassar.
3. **Agentes conversam entre si** quando configurado, e devem ser proativos em resolver problemas juntos.

### Gatilhos de trabalho

- Pedido de pessoa (mensagem ou tarefa).
- Pedido de outro agente.
- **Rotinas agendadas, webhooks e eventos do próprio app.**

### Autonomia

- **Livre por padrão** (default-allow); aprovação humana só para o que é sensível.
- O humano corrige com "não faça isso de novo", e o agente aprende.

### Quando um trabalho termina

Só dois finais válidos:

1. **Critério de aceite completo** e verificável (por exemplo, PR aberto ou mergeado, quando esse é o critério).
2. **Impedimento escalado:** o agente pede a resolução de forma clara, a outro agente ou a uma pessoa.

"Respondi" não é terminar. Silêncio nunca é um final.

### Visibilidade

O nível de acompanhamento é configurável: passo a passo ao vivo, check-ups periódicos ou só o resultado final.

## 6. Escopo

**Dentro (ao longo do tempo):** chat, tarefas, agentes, multi-cérebro, computadores dos agentes,
conectores e ferramentas, rotinas, webhooks, memória e skills, aprovações, orçamento, controle de término.

**Idiomas:** PT-BR e EN-US.

**Fora:** app de celular, Drive, e-mail, importação de outros apps, os outros idiomas.

**Também dentro:** navegador e desktop do agente (necessários, por exemplo, para redes sociais sem API).

## 7. Decisões complementares

- **Isolamento:** no macOS aceitamos isolamento mais fraco (agentes como o mesmo usuário, pastas
  separadas). O isolamento forte (um usuário por agente + limites de recursos) vem com a máquina Linux.
- **Times:** conceito explícito, com membros, chefe e regras de quem pode chamar quem.
- **Chefes:** canais e times podem ter, cada um, o seu chefe.
- **Mensagem sem menção:** depende de uma configuração do canal, "agentes respondem sempre".
  - **Desligada** (padrão em canais com pessoas conversando): só @menção explícita aciona agentes.
  - **Ligada:** responde, nesta ordem, o chefe do canal; senão, o chefe do time dono do canal;
    senão, o bot do workspace. Quem assume pode responder ou repassar a um agente mais adequado.
  - Conversa só entre pessoas (saudação, papo) não aciona ninguém, mesmo com a opção ligada.
- **Bot do workspace:** todo workspace nasce com um bot residente que conhece a aplicação, explica
  como ela funciona e ajuda a criar e configurar outros bots (inspiração: Dr. Eggbot, do OpenBot).

## 8. Ritmo

Projeto pessoal, construído incrementalmente, sem prazo fixo. Cada etapa deve deixar algo usável no dia a dia.
