# Design de telas — Agents Yard

> Resultado da conversa de design (branch `design-telas`, 2026-11-18). Wireframes em `wireframes/*.html`
> (HTML estático autocontido: abra no navegador; são interativos). Regras de produto novas que
> dependem do backend estão em [`pedidos-ao-agente-principal.md`](pedidos-ao-agente-principal.md).
> Referências de estudo (nunca cópia): Slack (lateral) e `agentes-chat/`.

## 1. Problema que motivou

"Nova tarefa" abria um formulário inline no **fim da página**, fora de vista, porque a rolagem era da página
inteira. As telas estavam chapadas (flat), sem movimento nem feedback. Esta rodada redefine **estrutura de
layout, padrões de sobreposição, hierarquia e movimento**.

## 2. Wireframes

| Arquivo | Conteúdo |
|---|---|
| `01-canal.html` | Layout base + Canal: lateral recolhível, painel direito à escolha, modal Nova tarefa, estados (conversa, vazio, carregando, erro) |
| `02-tarefas.html` | Quadro por status / por responsável, subtarefas, painel da tarefa (impedida, verificando), estados |
| `03-agentes.html` | Agentes e Times: cartões, painel de detalhes/edição, **builder de avatar** (usa o `AgentAvatar` real), criar time |
| `04-login-mobile.html` | Login (erro/loading) e mobile 360px: gaveta, folha de baixo, tela cheia, barra inferior |
| `05-estados-chat.html` | Selos, aprovação, pergunta, tarefa no chat, trabalhando, falha, offline, autocomplete, toasts |
| `06-dm.html` | Passo 6 (revisado em 2026-11-18, `design-dm-agentes`): DM com agente aberta pelo avatar na lateral, seção "Mensagens diretas" só com pessoas, engrenagem no rodapé, tela de DM, selo "via tarefa", passo "Enviou para…" (bloco e Atividade), toast de DM, botão "Mensagem", estados vazio/carregando |

Os avatares em letras nos wireframes 01, 02, 04 e 05 são **placeholders**: o produto usa `AgentAvatar`
(`packages/ui`), como no 03.

## 3. Decisões do dono do produto

- Referências: **lateral do Slack** e do agentes.chat. Densidade **confortável**. Tema **mantém Argila escuro**
  (claro como secundário); só layout e telas mudam.
- **Desktop primeiro**; mobile só registrado (layout já nasce responsivo).
- **Lateral recolhível** em uma coluna só de ícones/avatares.
- **Mensagens: mantém o estilo atual** (avatar à esquerda, agrupamento por autor), com mais respiro.
- **Painel direito é escolha do usuário**: ele decide o que ver (abas) e se vê algo (ocultar/mostrar).
- "Ver detalhes" da aprovação fica **inline** no cartão.
- Tarefas **não pertencem a canal**: são de agente, time ou pessoa. Subtarefa **é uma tarefa completa**.
  Líder do time distribui. Mãe pode ir a "Em revisão" a qualquer momento e o status das filhas acompanha.
  (detalhes em `pedidos-ao-agente-principal.md`).
- Builder de avatar na criação do agente.

## 4. Arquitetura de layout (regra principal)

```
┌────────┬──────────────────────────────────────────┐
│ Lateral│ Cabeçalho da página (fixo, 56px)         │
│ 264px  ├────────────────────────────┬─────────────┤
│ ou 68px│ Conteúdo (SÓ ISSO ROLA)    │ Painel      │
│ (rola  │                            │ direito     │
│ sozinha│ Composer / rodapé (fixo)   │ 360px (opc.)│
│ )      │                            │             │
└────────┴────────────────────────────┴─────────────┘
```

1. **A janela nunca rola.** `html, body { height:100%; overflow:hidden }`; o app é `height:100vh`.
2. **Cada região rola sozinha** (`min-height:0; overflow-y:auto`): lista de mensagens, colunas do quadro,
   corpo do painel, lista da lateral. Cabeçalho e composer são fixos. Nada que o usuário abre depende da
   posição de rolagem. Scrollbar de 8px.
3. Grid: `grid-template-columns: var(--sbw) 1fr` (lateral) e `1fr var(--pw)` (folha + painel), ambos com
   transição de largura (.28–.3s).
4. Cabeçalho com `backdrop-filter` (vidro) sobre o fundo.

### Lateral (estilo Slack)
- Seções recolhíveis: **Canais, Mensagens diretas (só pessoas), Tarefas, Agentes, Times**; "+" aparece no hover da seção.
- **Cabeçalho da seção Agentes:** **⚙ "Agentes e times"** ao lado do "+" (novo agente), alvo ≥28px, abre `/agents` e fica ativo nessa rota; sempre visível (também recolhida e na gaveta mobile). **Rodapé:** avatar/nome do usuário, **engrenagem ⚙ "Configurações"** (abre `/settings`, Configurações gerais) e tema.
- Item ativo: fundo `--acsoft` + barra de acento de 3px à esquerda (animada).
- Agentes com **avatar + ponto de estado** (trabalhando pulsa, aguardando âmbar, online verde, offline cinza).
- Badges: acento = não lido; âmbar = pendência que exige ação do humano.
- Busca/atalho `⌘K` no topo. `[` alterna lateral recolhida.
- **Recolhida (68px):** só ícones/avatares; badge vira ponto; nome em tooltip à direita. O ⚙ de Agentes fica no cabeçalho do grupo Agentes (tooltip "Agentes e times"); o rodapé empilha avatar, ⚙ (Configurações) e tema na vertical.

### Painel direito
- Largura 360px, entra com slide + fade; abas em controle segmentado com "thumb" deslizante.
- Conteúdo por contexto: Canal → Tarefa / Membros / Configurar; Tarefas → Detalhes / Atividade;
  Agentes → Perfil / Atividade / Configurar; Times → Visão geral / Membros / Configurar.
- Abre ao clicar num cartão; `✕` fecha; botão `▥` no cabeçalho alterna. **Lembrar a preferência** por usuário
  (localStorage).
- **Clicar num cartão nunca altera o cartão**: só marca com anel de acento e abre o painel.

## 5. Padrões de sobreposição (uma regra por intenção)

| Intenção | Padrão |
|---|---|
| **Criar** (Nova tarefa, Novo agente, Novo time, Novo canal) | **Modal centrado**: scrim desfocado, foco preso, `Esc`/clique fora fecham, botão primário mostra spinner ao enviar |
| **Ver ou editar** algo existente (tarefa, agente, time, config do canal) | **Painel lateral direito** (empurra o conteúdo, não cobre o chat) |
| Criação longa (Novo agente) | Modal **em etapas** (Identidade → Aparência → Cérebro) com prévia fixa |
| Confirmar/excluir | Diálogo pequeno; ações perigosas em "zona de perigo" vermelha |
| Ações da mensagem (⋯) | Menu flutuante |
| Resultado de ação | **Toast** inferior direito, some em 5s, não bloqueia |
| Mobile | Modal → **folha de baixo**; painel → **tela cheia**; lateral → **gaveta** |

**Proibido:** formulário inline renderizado no fluxo da página/lista.

## 6. Hierarquia e componentes

- **Uma ação primária por tela** (acento argila, sombra suave): ex. "Nova tarefa". O resto é secundário
  (`.btn.sec2`) ou fantasma (`.btn.ghost`). Perigo = `.btn.dan`.
- Selos (`.tag`): acento = origem ("como chefe", "pedido por @x"); azul `info` = em andamento/verificando;
  âmbar `warn` = aguardando/revisão; verde `ok` = concluída; vermelho `dan` = impedida/falhou.
- Cartões: `--s1`, borda `--line`, raio 12–16px; hover sobe 1–3px e clareia a borda; selecionado = borda de
  acento + anel de 3px `--acsoft`.
- Barra de progresso de critérios (`.bar`) em todo cartão de tarefa; contador de subtarefas `☰ feitas/total`.
- Avatar de **time** = quadrado arredondado (diferente do avatar de agente).
- Controle segmentado para alternar visões (Todas/Minhas pendências, Por status/Por responsável).

## 7. Movimento e feedback (obrigatório)

Todas as durações curtas; `prefers-reduced-motion: reduce` desliga tudo.

| Elemento | Efeito |
|---|---|
| Troca de página/aba | fade + slide de 8px, 250–350ms (`cubic-bezier(.2,.8,.2,1)`) |
| Modal | entra com mola (`cubic-bezier(.34,1.4,.5,1)`) + scrim com blur |
| Painel direito / lateral | slide + largura animada .28–.3s |
| Botão | hover brilha; `:active` afunda 1px/escala .98; loading = spinner |
| Item de lista | hover com fundo; ativo com barra que cresce |
| Mensagem nova | fade + subida 8px |
| Agente trabalhando | ponto pulsante, "…" pulsando, cursor piscante no texto em stream |
| Cartão de aprovação pendente | "respira" (sombra âmbar) |
| Barra de progresso | preenche ao montar |
| Checkbox/switch | mola no knob/check |
| Carregamento | **skeleton** (shimmer), nunca tela vazia |
| Erro de ação | tremor curto (login) + faixa vermelha |

## 8. Estados obrigatórios por tela

Vazio (ilustração/ícone + título + ação), Carregando (skeleton), Erro (mensagem + "Tentar de novo"),
e os específicos: agente trabalhando, aguardando aprovação, tarefa impedida, verificando, agente offline,
falha de execução, mobile 360px. Ver `01` e `05` para o catálogo.

## 9. Mudanças necessárias por tela (fatias de implementação)

Ordem sugerida: **F1 → F2 → F3 → F4 → F5** (F1 destrava as demais).

### F1 — Estrutura de layout e movimento (todas as telas)
- Novo `AppShell`: grid lateral + folha + painel; janela sem rolagem; regiões com rolagem própria.
- Lateral: seções recolhíveis, estados de agente, badges, modo recolhido (68px), ⌘K, tooltips.
- Painel direito reutilizável (`SidePanel`) com abas, abrir/fechar e preferência salva.
- Componentes base: `Modal`/`Dialog` (scrim, foco preso, Esc), `Toast`, `Skeleton`, `Button` (loading/active),
  `SegmentedControl`, `Switch`, `Tag`.
- Tokens de movimento (durações e curvas) e `prefers-reduced-motion`.

### F2 — Canal (`/channels/:id`)
- Cabeçalho fixo com título, membros (stack de avatares), **Nova tarefa** (primário) e `▥`.
- **Remover** o formulário inline; "Nova tarefa" e "Transformar em tarefa (⋯)" abrem **Modal**.
- "Configurar canal" vira aba do painel direito (não mais painel próprio sobreposto).
- Lista de mensagens com rolagem própria, composer fixo; cartões de aprovação/pergunta/tarefa conforme `05`.
- Estados: vazio, carregando, erro, "X está trabalhando…", agente offline, falha.

### F3 — Tarefas (`/tasks`)
- Barra de filtros própria abaixo do cabeçalho: Todas/Minhas pendências, **Por status / Por responsável**,
  seletor de agente/time, "↳ Subtarefas".
- Quadro com colunas de rolagem própria; **clicar no cartão não altera o cartão**, abre o painel.
- Painel da tarefa: faixa de impedida/verificando, atribuído a, verificador, subtarefas (abre como tarefa,
  com trilha ← mãe), critérios, origem, ações. **Depende de** `pedidos-ao-agente-principal.md`
  (tarefa sem canal, times, subtarefas).
- Modal Nova tarefa: título, descrição, **Atribuir a** (agente/time/pessoa), verificador, critérios, subtarefas.

### F4 — Agentes e Times (`/agents`)
- Página com abas Agentes/Times, cartões com atividade ao vivo, modelo, time e contador. Acesso pela **engrenagem ⚙ ao lado do "+" da seção Agentes** na lateral. A **foto do agente no cartão abre a DM** dele (💬 no hover); o resto do cartão só abre o painel.
- Painel de detalhes/edição (substitui o formulário lateral de hoje); zona de perigo.
- **Modal "Novo agente" em 3 etapas** com **builder de avatar** (opções de `AvatarConfig`: pele, cabelo,
  cor do cabelo, olhos, barba, óculos, cabeça, roupa, cor da roupa, fundo, crachá; "Surpreenda-me",
  "Restaurar", prévia por estado). Persistir `avatar` (JSON validado por `parseAvatarConfig`).
- Times: criar/editar, líder, membros. **Depende de** entidade Time no backend.

### F5 — Login e responsivo
- Login com cartão de vidro, loading no botão, erro com tremor.
- Breakpoint ≤ 768px: lateral → gaveta, painel → tela cheia, modal → folha de baixo, barra inferior de abas.
  (Baixa prioridade; implementar só se sobrar tempo.)

## 10. Regras para os implementadores

1. Respeitar a estrutura do §4: **nunca** deixar a página rolar; sempre dar `min-height:0` ao filho flex/grid
   que rola.
2. Aplicar **uma** regra de sobreposição do §5; não inventar outro padrão.
3. Usar apenas tokens `--ay-*` de `packages/ui/src/styles/tokens.css` (os wireframes usam aliases curtos:
   `--bg`=`--ay-bg`, `--s1`=`--ay-surface`, `--ac`=`--ay-accent`, etc.). Não colorir com hex solto.
4. Todo componente interativo tem hover, active, foco visível e (quando assíncrono) estado de loading.
5. Todo trecho novo respeita `prefers-reduced-motion`.
6. Acessibilidade: modal com `role="dialog"`, foco preso e retorno do foco; abas com `role="tablist"`;
   alvos de clique ≥ 28px; contraste conforme tokens.
7. Textos em português; chaves de i18n existentes em `apps/web/src/i18n`.
8. Testes: cobrir abrir/fechar do painel, modal (Esc/foco), rolagem só no conteúdo, e os estados do §8.

## Ajustes da conferência visual (passo 5, fatia 05)

- **Painel de Tarefas nasce fechado**: só abre ao escolher uma tarefa (ou pelo `▥`); a preferência salva não reabre o painel vazio, e fechar (`✕`/`▥`) limpa a seleção. Deep link com `?task=` abre o painel.
- **Quadro com muitas colunas**: o quadro rola na horizontal *dentro da sua região* (`overflow-x:auto`, `overflow-y:hidden`, colunas `minmax(220px,1fr)` com `min-width:0`), como no wireframe; a janela nunca rola e cada coluna rola na vertical.
- **Textos longos em cartão** (motivo do impedimento, descrição, resumo): no máximo 2 linhas (`.ay-clamp2`/line-clamp); o texto completo fica no painel.
- **Aguardando subtarefas** (in_progress, filha aberta, sem execução ativa): selo no cartão e faixa informativa no painel. A "pasta da tarefa" fica de fora enquanto o `TaskDTO` não a trouxer.

## Mensagens diretas e `send_message` (passo 6 — `06-dm.html`)

- **Como se inicia uma DM com agente (decisão 2026-11-18):** clicar no **avatar ou no nome** do agente na seção Agentes da lateral (a linha inteira é um alvo só) ou na **foto do agente** no cartão de "Agentes e times". Se ainda não há DM, o clique a cria (idempotente) e abre já a tela vazia "Comece a conversa com X". O agente da lateral fica destacado enquanto a DM dele está aberta. O ⌘K também acha agentes e abre a DM.
- **Lateral:** a seção "Mensagens diretas" lista **apenas conversas com pessoas** (avatar + nome, badge de acento com não lidas); DM com agente **não** aparece ali. "+" (hover da seção) abre o modal **Nova mensagem**, **só com pessoas** (busca pessoa); texto de ajuda "Para falar com um agente, clique no avatar dele em Agentes" e vazio "Só você por aqui". Canais também ganham badge de não lidas.
- **Badge do agente na lateral:** **um só por linha, prioridade âmbar > acento**: âmbar = aprovação pendente (exige ação), senão acento = não lidas da DM; o tooltip lista os dois ("2 não lidas · 1 aprovação"). O ponto de estado do avatar continua (trabalhando pulsa, aguardando âmbar, online verde, offline cinza). Recolhida (68px): o badge vira ponto e o tooltip diz "Yardie · trabalhando · Enviar mensagem".
- **Engrenagens:** a ⚙ **"Agentes e times"** fica no cabeçalho da seção Agentes, ao lado do "+", e abre `/agents`; a ⚙ **"Configurações"** do rodapé abre `/settings` (Configurações gerais). Ambas iguais expandida, recolhida e na gaveta mobile.
- **Configurações gerais (`/settings`):** layout base (cabeçalho fixo 56px, conteúdo rola sozinho, janela nunca rola) com seções **Aparência** (tema claro/escuro; o botão de tema do rodapé continua), **Conta** (nome e e-mail da sessão; sem "Sair" enquanto não houver logout) e **Workspace** (nome da org e lista de membros somente leitura).
- **Tela de DM = tela de canal sem "Nova tarefa" e sem configurar.** Cabeçalho com avatar, nome e estado do outro; **um botão fantasma "Perfil"** abre o painel do agente (a "página do agente" é a DM + este painel). Composer sem exigir `@`: na DM o agente sempre responde.
- **Painel do agente na DM:** abas **Perfil · Conversas · Tarefas · Atividade**. Perfil tem "Editar agente" (só dono) — o botão "Mensagem" só existe fora da DM: no painel do agente em "Agentes e times" e na lista de pessoas do painel do canal. **Tarefas** (nova) lista as tarefas atribuídas ao agente; abrir uma mostra o detalhe no painel com "← Tarefas" (fatia futura opcional: o resto da navegação independe dela).
- **Mobile:** a gaveta tem as mesmas seções e a ⚙ no rodapé; a DM do agente abre em tela cheia e "Perfil" abre o painel em tela cheia.
- **Mensagem enviada por tarefa** (`sentByTask`): selo neutro "via tarefa <título>" ao lado do autor; clicar abre a tarefa no painel direito (ver/editar = painel, regra do §5).
- **Passo `message_sent`:** "Enviou para #canal" / "Enviou DM para <nome>" (nome com link) no bloco de passos da execução e, igual, na aba Atividade da tarefa.
- **Toast** de DM recebida fora dela: avatar, remetente e prévia; clicar abre a DM; some em 5s.
- **DM agente↔agente não entra na lateral:** "Mensagens diretas" só lista DMs em que o humano participa.
- **Aba "Conversas" no painel do agente** (aberto pelo botão "Perfil" no cabeçalho da DM): lista as DMs do agente com outros agentes ("Yardie ↔ Revisor · 3 msgs · há 2 min"). Clicar abre a conversa **no próprio painel**, somente leitura: selo "conversa entre agentes", mensagens com bloco de execução recolhível e selo "via tarefa", **sem composer**; "← Conversas" volta à lista. Exemplo no wireframe: Yardie pede revisão ao Revisor via `send_message` e o Revisor responde.
- **Estados:** DM vazia ("Comece a conversa com X"), carregando (skeleton), agente trabalhando/offline como no `05`.
