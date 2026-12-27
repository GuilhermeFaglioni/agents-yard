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

| Arquivo                       | Conteúdo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `01-canal.html`               | Layout base + Canal: lateral recolhível, painel direito à escolha, modal Nova tarefa, estados (conversa, vazio, carregando, erro); anexos no compositor (passo 15 · 03)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `02-tarefas.html`             | Quadro por status / por responsável, subtarefas, painel da tarefa (impedida, verificando), estados                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `03-agentes.html`             | Agentes e Times: cartões, painel de detalhes/edição, **builder de avatar** (usa o `AgentAvatar` real), criar time                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `04-login-mobile.html`        | Login (erro/loading) e mobile 360px: gaveta, folha de baixo, tela cheia, barra inferior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `05-estados-chat.html`        | Selos, aprovação, pergunta, tarefa no chat, trabalhando, falha, offline, autocomplete, toasts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `06-dm.html`                  | Passo 6 (revisado em 2026-11-18, `design-dm-agentes`): DM com agente aberta pelo avatar na lateral, seção "Mensagens diretas" só com pessoas, engrenagem no rodapé, tela de DM, selo "via tarefa", passo "Enviou para…" (bloco e Atividade), toast de DM, botão "Mensagem", estados vazio/carregando                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `07-arquivos-agente.html`     | Passo 7 (`passo-7-00-wireframe`): tela **Arquivos** (raízes Workspace/Times/Agentes, árvore, visualizador no painel, subir/baixar/nova pasta/renomear/apagar, somente leitura, desconectado, vazio, carregando, time dev), link de arquivo no chat, passo "Atualizou a memória", aprovação de ferramenta MCP, abas **Ferramentas / Conexões / Memória** do agente, Configurações → **MCPs** e **CLIs**, **acesso às skills** (abas em Configurações, “＋ Nova skill” nos painéis do agente/time, estado vazio), **tipo do time** Geral/Dev                                                                                                                                                                                                                                                                                                                                                                  |
| `08-configuracoes.html`       | Passo 8 (`docs/passo-8-wireframe-configuracoes`): **redesenho de Configurações** — navegação lateral de seções agrupadas, coluna de leitura centrada, linhas de configuração, listas MCPs/CLIs/Skills como tabela + painel de edição, estados vazio/carregando/erro/somente leitura, mobile (lista → seção). Atalho por hash: `#sec=mcps&st=empty&own=false&vp=mlist&theme=light&rail=1&edit=mcp:notion`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `09-catalogo-conectores.html` | Passo 8 · fatia 06 (`docs/passo-8-wireframe-catalogo`): **catálogo de conectores** — seção única "Conectores" (MCP + CLI) com galeria "Disponíveis" (cartões com monograma, selo de estado e ação), busca + filtro Todos/MCP/CLI, modal de adicionar (CLI: comando por SO copiável, verificação ao vivo, credencial/login; MCP: OAuth direto ou token), painel do preset instalado, "Conectores personalizados" abaixo; vazio/carregando/erro/membro/mobile ≤767px/claro-escuro. Atalho por hash: `#st=empty&own=false&vp=mlist&theme=light&kind=cli&q=git&edit=gh&add=vercel&cus=1`                                                                                                                                                                                                                                                                                                                        |
| `10-rotinas-regras.html`      | Passo 9 · fatia 00 (`passo-9-00-contratos`): **Rotinas, prazos, regras e skills** — item **Rotinas** na lateral (abaixo de Tarefas); lista (gatilho resumido, responsável, próxima execução, hoje/teto, pausar/retomar/rodar agora); criar (modal) e editar (painel) com gatilho Agenda / Webhook / Evento do app, destino, modelo de tarefa, teto diário e acompanhamento; detalhe com histórico de disparos e entregas do webhook (últimas 50); formulário de tarefa com **prazo** e **acompanhamento** + selos “vence em…/atrasada”; painel do agente com abas **Perfil / Regras / Skills**; chat com aprovação negada + “Lembrar como regra”, check-ups e “só resultado”, lembrete e escalonamento de prazo; vazio/carregando/erro/membro/mobile/claro-escuro. Atalho por hash: `#scr=list&rt=rt2&st=empty&own=false&vp=m&theme=light&rail=1&fu=check&tab=regras&full=1&new=rt:hook&deny=1&edit=rt:rt1` |
| `13-primeiro-acesso.html` | Primeiro acesso, senha nova, "Esqueci a senha" e trocar senha |

Os avatares em letras nos wireframes 01, 02, 04, 05, 06, 07, 09 e 10 são **placeholders**: o produto usa `AgentAvatar`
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

| Intenção                                                                 | Padrão                                                                                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| **Criar** (Nova tarefa, Novo agente, Novo time, Novo canal)              | **Modal centrado**: scrim desfocado, foco preso, `Esc`/clique fora fecham, botão primário mostra spinner ao enviar |
| **Ver ou editar** algo existente (tarefa, agente, time, config do canal) | **Painel lateral direito** (empurra o conteúdo, não cobre o chat)                                                  |
| Criação longa (Novo agente)                                              | Modal **em etapas** (Identidade → Aparência → Cérebro) com prévia fixa                                             |
| Confirmar/excluir                                                        | Diálogo pequeno; ações perigosas em "zona de perigo" vermelha                                                      |
| Ações da mensagem (⋯)                                                    | Menu flutuante                                                                                                     |
| Resultado de ação                                                        | **Toast** inferior direito, some em 5s, não bloqueia                                                               |
| Mobile                                                                   | Modal → **folha de baixo**; painel → **tela cheia**; lateral → **gaveta**                                          |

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

| Elemento                     | Efeito                                                           |
| ---------------------------- | ---------------------------------------------------------------- |
| Troca de página/aba          | fade + slide de 8px, 250–350ms (`cubic-bezier(.2,.8,.2,1)`)      |
| Modal                        | entra com mola (`cubic-bezier(.34,1.4,.5,1)`) + scrim com blur   |
| Painel direito / lateral     | slide + largura animada .28–.3s                                  |
| Botão                        | hover brilha; `:active` afunda 1px/escala .98; loading = spinner |
| Item de lista                | hover com fundo; ativo com barra que cresce                      |
| Mensagem nova                | fade + subida 8px                                                |
| Agente trabalhando           | ponto pulsante, "…" pulsando, cursor piscante no texto em stream |
| Cartão de aprovação pendente | "respira" (sombra âmbar)                                         |
| Barra de progresso           | preenche ao montar                                               |
| Checkbox/switch              | mola no knob/check                                               |
| Carregamento                 | **skeleton** (shimmer), nunca tela vazia                         |
| Erro de ação                 | tremor curto (login) + faixa vermelha                            |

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
- **Quadro com muitas colunas**: o quadro rola na horizontal _dentro da sua região_ (`overflow-x:auto`, `overflow-y:hidden`, colunas `minmax(220px,1fr)` com `min-width:0`), como no wireframe; a janela nunca rola e cada coluna rola na vertical.
- **Textos longos em cartão** (motivo do impedimento, descrição, resumo): no máximo 2 linhas (`.ay-clamp2`/line-clamp); o texto completo fica no painel.
- **Aguardando subtarefas** (in_progress, filha aberta, sem execução ativa): selo no cartão e faixa informativa no painel. A "pasta da tarefa" fica de fora enquanto o `TaskDTO` não a trouxer.

## Mensagens diretas e `send_message` (passo 6 — `06-dm.html`)

- **Como se inicia uma DM com agente (decisão 2026-11-18):** clicar no **avatar ou no nome** do agente na seção Agentes da lateral (a linha inteira é um alvo só) ou na **foto do agente** no cartão de "Agentes e times". Se ainda não há DM, o clique a cria (idempotente) e abre já a tela vazia "Comece a conversa com X". O agente da lateral fica destacado enquanto a DM dele está aberta. O ⌘K também acha agentes e abre a DM.
- **Lateral:** a seção "Mensagens diretas" lista **apenas conversas com pessoas** (avatar + nome, badge de acento com não lidas); DM com agente **não** aparece ali. "+" (hover da seção) abre o modal **Nova mensagem**, **só com pessoas** (busca pessoa); texto de ajuda "Para falar com um agente, clique no avatar dele em Agentes" e vazio "Só você por aqui". Canais também ganham badge de não lidas.
- **Badge do agente na lateral:** **um só por linha, prioridade âmbar > acento**: âmbar = aprovação pendente (exige ação), senão acento = não lidas da DM; o tooltip lista os dois ("2 não lidas · 1 aprovação"). O ponto de estado do avatar continua (trabalhando pulsa, aguardando âmbar, online verde, offline cinza). Recolhida (68px): o badge vira ponto e o tooltip diz "Yardie · trabalhando · Enviar mensagem".
- **Engrenagens:** a ⚙ **"Agentes e times"** fica no cabeçalho da seção Agentes, ao lado do "+", e abre `/agents`; a ⚙ **"Configurações"** do rodapé abre `/settings` (Configurações gerais). Ambas iguais expandida, recolhida e na gaveta mobile.
- **Configurações gerais (`/settings`):** layout base (cabeçalho fixo 56px, conteúdo rola sozinho, janela nunca rola) com seções **Aparência** (tema claro/escuro; o botão de tema do rodapé continua), **Conta** (nome e e-mail da sessão; sem "Sair" enquanto não houver logout) e **Workspace** (nome da org e lista de membros somente leitura), em **abas deep-linkable** (`/settings?tab=skills`, ver passo-7-11) com a aba **Skills**.
- **Tela de DM = tela de canal sem "Nova tarefa" e sem configurar.** Cabeçalho com avatar, nome e estado do outro; **um botão fantasma "Perfil"** abre o painel do agente (a "página do agente" é a DM + este painel). Composer sem exigir `@`: na DM o agente sempre responde.
- **Painel do agente na DM:** abas **Perfil · Conversas · Tarefas · Atividade**. Perfil tem "Editar agente" (só dono) — o botão "Mensagem" só existe fora da DM: no painel do agente em "Agentes e times" e na lista de pessoas do painel do canal. **Tarefas** (nova) lista as tarefas atribuídas ao agente; abrir uma mostra o detalhe no painel com "← Tarefas" (fatia futura opcional: o resto da navegação independe dela).
- **Mobile:** a gaveta tem as mesmas seções e a ⚙ no rodapé; a DM do agente abre em tela cheia e "Perfil" abre o painel em tela cheia.
- **Mensagem enviada por tarefa** (`sentByTask`): selo neutro "via tarefa <título>" ao lado do autor; clicar abre a tarefa no painel direito (ver/editar = painel, regra do §5).
- **Passo `message_sent`:** "Enviou para #canal" / "Enviou DM para <nome>" (nome com link) no bloco de passos da execução e, igual, na aba Atividade da tarefa.
- **Toast** de DM recebida fora dela: avatar, remetente e prévia; clicar abre a DM; some em 5s.
- **DM agente↔agente não entra na lateral:** "Mensagens diretas" só lista DMs em que o humano participa.
- **Aba "Conversas" no painel do agente** (aberto pelo botão "Perfil" no cabeçalho da DM): lista as DMs do agente com outros agentes ("Yardie ↔ Revisor · 3 msgs · há 2 min"). Clicar abre a conversa **no próprio painel**, somente leitura: selo "conversa entre agentes", mensagens com bloco de execução recolhível e selo "via tarefa", **sem composer**; "← Conversas" volta à lista. Exemplo no wireframe: Yardie pede revisão ao Revisor via `send_message` e o Revisor responde.
- **Estados:** DM vazia ("Comece a conversa com X"), carregando (skeleton), agente trabalhando/offline como no `05`.

## Arquivos, ferramentas, conexões e memória (passo 7 — `07-arquivos-agente.html`)

- **Lateral:** nova seção **Arquivos** (item "Pastas e arquivos") **abaixo de Tarefas**, rota própria; recolhida vira só o ícone com tooltip. As engrenagens não mudam (⚙ ao lado do "+" em Agentes = "Agentes e times"; ⚙ do rodapé = Configurações).
- **Tela Arquivos** (cabeçalho fixo 56px, janela nunca rola, só a árvore rola): ação primária **"Subir arquivo"**; "Nova pasta" é secundária. Abaixo do cabeçalho, barra com **controle segmentado Workspace · Times · Agentes** e, em Times/Agentes, **chips com avatar** (time = quadrado arredondado, agente = redondo/`AgentAvatar`; time mostra o selo Geral/Dev) e uma faixa informativa do escopo. Tabela em árvore: nome, tamanho, modificado; ações no hover (⭳ baixar só arquivo, ✎ renomear, 🗑 apagar), alvos ≥28px.
- **Regras de sobreposição aplicadas:** _criar_ = modal (Nova pasta, Subir arquivo — limite de 10 MB por arquivo, arquivo maior aparece recusado na lista); _ver/editar_ = **painel** (visualizador: markdown renderizado, texto com números de linha, imagem sobre xadrez, binário "sem pré-visualização"; **renomear acontece dentro do painel**; botão ⤢ amplia o painel de 360 para 560px só aqui); _apagar_ = diálogo pequeno de confirmação ("não dá para desfazer"); resultado = toast. O painel nasce fechado e abre ao escolher um arquivo.
- **Somente leitura:** `.git`, `node_modules` e `.cache` aparecem **recolhidos** com 🔒 e selo "somente leitura"; podem ser abertos para navegar (mostram os primeiros itens + "mostrando N de M"), mas **sem ações** e com Renomear/Apagar desativados no painel.
- **Estados:** carregando (skeleton), vazio ("Nenhum arquivo ainda" + Subir/Nova pasta), **computador desconectado** (ícone, texto "os arquivos ficam no computador do runner", "Tentar de novo"; ações do cabeçalho desativadas).
- **Time dev na árvore:** `repo/` com selo `⎇ main` e `worktrees/<tarefa>` (12 caracteres) com selo do título da tarefa e a branch `yard/<tarefa>`; faixa azul com repositório, branch base, nº de worktrees e link "instruções do ambiente" (abre o painel do time).
- **Link no chat:** caminho do workspace vira "chip" de arquivo (📄 + caminho em mono, cor de acento) que **abre o arquivo no painel sem sair da conversa**; o painel tem "Abrir em Arquivos". Caminho fora do workspace continua texto simples.
- **Passos e aprovações no chat:** passo **"🧠 Atualizou a memória"** (expande o que foi anexado/substituído + link para a aba Memória); ferramenta de MCP **confiável** aparece como passo comum com selo "MCP confiável"; ferramenta de MCP **não confiável** usa o cartão de aprovação existente (âmbar, "respira") com selo "MCP · <nome>", argumentos em bloco, Aprovar / Negar / "Ver detalhes" **inline** (que cita "marcar como confiável em Configurações → MCPs"). WebSearch/WebFetch aparecem como passos, sem aprovação.
- **Painel do agente (abas):** Perfil · **Ferramentas** · **Conexões** · **Memória** · Atividade · Configurar. Com 6 abas, o controle segmentado **rola na horizontal** dentro do painel (o "thumb" acompanha e a aba ativa é centralizada); vale também para o painel aberto pelo "Perfil" da DM.
  - **Ferramentas:** 8 chaves (Read, Glob, Grep, Write, Edit, Bash, WebFetch, WebSearch) com nome em mono, descrição e selo âmbar **"pede aprovação"** em Write/Edit/Bash; WebFetch/WebSearch com selo cinza "🌐 sem aprovação" e aviso azul de internet. A linha inteira é o alvo (≥28px); cada troca salva na hora e mostra toast. "Restaurar padrão" volta a Read, Glob, Grep, Write, Edit, Bash. A verificação é sempre só leitura (texto de ajuda).
  - **Conexões:** grupos **MCPs** e **CLIs** da org, cada linha com chave. Selos: tipo/autenticação, **conectado/expirado**, **confiável / pede aprovação**; CLI **instalada / não instalado**. Linha "expirado" ou "não instalado" tem a chave **desativada** e explica o que fazer (reconectar em Configurações / instalar). Se há CLI ligada e **Bash desligado**, faixa âmbar avisa e leva à aba Ferramentas.
  - **Memória:** textarea editável, **contador `n / 8.000`** (âmbar > 7.000, vermelho "excede em N" e **Salvar desativado** acima de 8.000), Salvar (só habilitado se mudou), Descartar, **Limpar** (diálogo de confirmação) e **Histórico** dos passos `memory_updated` (selo anexou/substituiu, texto, quando, quem; "ver na conversa").
- **Memória do time:** aba **Memória** no painel do time (Visão geral · Membros · **Memória** · Configurar), com o mesmo componente da memória do agente (textarea, contador `n / 8.000`, Salvar/Descartar/Limpar com confirmação, histórico de passos). É compartilhada por todos os membros e somada à memória de cada agente no prompt; qualquer membro escreve com `update_memory` (escopo “time”). A Visão geral mostra a primeira linha + contagem e o card do time ganha o chip `🧠 N car.`. No chat, o passo é **“🧠 Atualizou a memória do time”** (link “ver memória do Time Dev”), separado do passo da memória do agente.
- **Skills e escopo em 3 níveis (agentes e times):** instruções reutilizáveis cadastradas em **Configurações → Skills** (lista; modal “Nova skill” com nome, “Quando usar”, instruções em Markdown, arquivos de apoio ≤10 MB, “Importar SKILL.md”; editar = painel). Só o dono cadastra. **Cada skill tem um escopo, excludente:** **Todo o workspace** (todos os agentes, inclusive os futuros) · **Times** (só membros dos times marcados) · **Agentes** (só os marcados, em qualquer time). Escolha no controle “Quem pode usar” do modal/painel, com a lista de times ou agentes (avatar + chave). A lista mostra o escopo em selo e quem pode usar. **Abas Skills** (agente: Perfil · Ferramentas · Conexões · **Skills** · Memória · Atividade · Configurar; time: Visão geral · Membros · **Skills** · Memória · Configurar) mostram o que o agente/time pode usar e deixam ligar/desligar **só as skills do escopo correspondente** (agente → “Agentes”, time → “Times”); as demais ficam bloqueadas com selo de origem: “todo o workspace”, “via Time X” ou “escopo: times/agentes”. Só nome + descrição entram sempre no prompt; as instruções são lidas sob demanda (por isso o aviso “Read desligado” na aba do agente). No chat, o passo é “✓ Usou a skill `nome`” com selo “skill”.
  - **Só o dono edita:** para não-dono, chaves, memória e formulários ficam esmaecidos e sem clique, com faixa "Só o dono do workspace edita aqui" (wireframe: botão "Ver como: membro").
- **Acesso às skills (passo-7-11, aprovado pelo dono do produto após teste: "não acho onde adicionar"):**
  - **Configurações em abas:** `/settings` vira controle segmentado `role="tablist"` **Aparência · Conta · Workspace · Skills** (MCPs e CLIs chegam no passo 8 e já existem: `mcps`, `clis`). Cada aba tem link direto por `?tab=`: `appearance`, `account`, `workspace`, `skills` (padrão: `appearance`; valor inválido cai no padrão). A aba ativa vai para a URL, então voltar/recarregar mantém a aba.
  - **Aba Skills:** cabeçalho com título, frase e **uma** ação primária “＋ Nova skill” (só o dono; o modal é o mesmo de antes). **Não-dono** vê a lista (sem abrir o editor) e a faixa “Só o dono do workspace cadastra e edita skills”.
  - **Nas abas Skills do painel do agente e do time:** barra no topo com **“＋ Nova skill”** (só o dono; some para os demais) e o link **“Gerenciar skills”** → `/settings?tab=skills` (para não-dono, “Ver todas as skills”). O botão abre o **mesmo modal** com o escopo já escolhido: no agente, escopo **Agentes** com aquele agente marcado; no time, escopo **Times** com aquele time marcado. Uma nota no topo do modal diz “Já marcada para <nome>”; dá para mudar em “Quem pode usar”. Ao criar, a lista da aba atualiza e o toast confirma.
  - **Estado vazio (nenhuma skill na org):** na aba de Configurações e nas abas do agente/time, ilustração ✦ + “Nenhuma skill ainda” + explicação do que é uma skill (jeito de trabalhar ensinado uma vez, em Markdown, usado quando a tarefa pede) + botão primário **“＋ Criar primeira skill”** (no agente/time já com o escopo preselecionado). No vazio, o botão do cabeçalho some (uma ação primária por tela). **Não-dono** vê a explicação e “Peça ao dono do workspace para criar a primeira skill.”, sem botão.
  - **Lateral: sem item “Skills”.** Decisão: **não** adicionar. Skills são configuração (poucas vezes por semana), não um destino de uso diário como canais, tarefas e arquivos; um quinto item na lateral competiria com eles e só duplicaria caminhos que já existem (⚙ Configurações → Skills e os botões dentro de cada agente/time, que é onde a pessoa estava quando procurou). O problema era achar o “adicionar” no ponto de uso, resolvido pelos botões nas abas. Reavaliar se o uso mostrar que se procura skills fora desses lugares.
  - Wireframe: barra “Skills 7.11” (Nova no agente / no time, Vazio em Config / Agente / Time) e “Ver como: membro” para conferir o não-dono.
- **Configurações → MCPs / CLIs** (passo 8): controle segmentado Aparência · Conta · Workspace · **Skills** · **MCPs** · **CLIs** (as abas MCPs e CLIs só chegam no passo 8; o passo 7 entrega as quatro primeiras); ação primária da seção ("Novo MCP" / "Nova CLI"). Lista de cartões; **clicar abre o painel** com o formulário preenchido (editar = painel) e zona de perigo "Excluir"; **criar = modal**. Segredos sempre como **"•••• definido"** + botão **Trocar** (nunca o valor).
  - **MCP:** tipo `http (URL)` / `stdio (comando)`; http → autenticação Nenhuma / Cabeçalho / **OAuth**; stdio → comando, argumentos e variáveis de ambiente secretas; chave **Confiável** com explicação. O selo de status **só existe em OAuth**: `● conectado` ou `● expirado` + botão **Reconectar** (na linha e no painel, com faixa âmbar). No modal com OAuth, o botão vira **"Criar e conectar"** e abre a autorização do provedor; "Avançado" guarda client id/secret para servidores sem registro automático.
  - **CLI:** nome, comando (verifica o binário ao digitar: `instalada` + caminho / `não instalado`, sem bloquear o cadastro), descrição de uso (diz que vai no prompt "CLIs disponíveis: …"), variáveis secretas e chave Confiável ("comandos `gh …` dispensam aprovação do Bash").
  - **Implementação (passo-8-04):** as abas MCPs e CLIs existem em `/settings?tab=mcps|clis`. Nome de MCP segue a regra do servidor (letras ASCII, dígitos, ponto e hífen; não pode ser `yard`), por isso os exemplos viram `servidor-teste`. A verificação do binário roda no computador do primeiro agente com máquina conectada (rota de verificação de comando não salvo) e mostra `instalada`/`não instalado` sem o caminho. **Credenciais de CLI não entram no ambiente do Bash:** só no processo da própria CLI (texto do wireframe corrigido). Variáveis secretas e cabeçalho: ao trocar/adicionar uma, informe os valores de todas (o servidor substitui o registro inteiro e os valores salvos nunca voltam ao navegador). A chave de um MCP/CLI já vinculado, mas expirado/ausente, continua desligável (só o bloqueio de _ligar_ vale). A aprovação de MCP no chat mostra `servidor › ferramenta`; os argumentos da chamada não vêm do servidor e ficam de fora.
- **Times (Geral/Dev):** _Novo time_ é modal com **Tipo Geral | Dev** (cada um com uma frase explicando o ambiente). Dev revela **URL do repositório** (obrigatória — erro inline) e **Branch base** (padrão `main`); "Instruções do ambiente" existe nos dois tipos (opcional, vai no prompt de quem roda no time). No painel do time, Visão geral mostra tipo, repositório, clone único e **worktrees ativos** ("removido quando a tarefa conclui ou cancela; branch mantida"), mais "Ver arquivos do time"; em Configurar o **tipo é só leitura** (definido na criação).
- **Estados e checklist cobertos no wireframe:** vazio, carregando, erro de validação, desconectado, expirado, não instalado, excede o limite, somente leitura, não-dono; modais com `role="dialog"`, foco preso/devolvido e `Esc`; abas com `role="tablist"`; `prefers-reduced-motion` respeitado.

## Atividade da tarefa no chat (passo 7.16, wireframe `05` §4 e §8)

- **O canal não mostra mais execuções de tarefa.** Execuções `task`, `verify` e `child_*` (e seus passos) saem da timeline; sobram mensagens, cartões de aprovação/pergunta e posts de `send_message`.
- **Cartão da tarefa com "Atividade":** rodapé recolhível, **fechado por padrão**: "▸ Atividade · N execuções" (escondido se N = 0). Aberto: lista compacta **agrupada por subtarefa** (título da tarefa, "↳ subtarefa"); cada execução mostra avatar + agente, selo do papel (trabalhando · verificando · revisando), hora e "N passos", que expande os passos (reuso do bloco de passos). Atualiza ao vivo enquanto aberto. Alvos ≥ 28 px, `prefers-reduced-motion` respeitado.
- **Painel da tarefa:** a aba Atividade usa o mesmo bloco (dados de `GET /tasks/:id/runs`).
- **Fim da tarefa raiz:** o servidor insere no canal de origem uma mensagem de sistema com `taskRef`; a web a desenha como o **cartão da tarefa** de novo no fim do canal (concluída / aguardando você / cancelada), sem balão de texto. O usuário recebe um **toast** (tom ok para concluída, neutro para aguardando, ruim para cancelada) com a ação "Abrir tarefa" (abre o painel). Não há mensagem de texto de agente.

## Configurações — redesenho (passo 8, `08-configuracoes.html`)

> Substitui o layout de abas (controle segmentado de 6 itens) descrito em "Configurações em abas" e "Configurações → MCPs / CLIs" acima. O **conteúdo funcional** de cada seção não muda; muda a organização e o visual. **Problema que motivou:** conteúdo colado na lateral recolhida sem respiro, 6 abas em um controle segmentado, Aparência como um cartão estreito solto, sem hierarquia nem largura de leitura.

- **Estrutura (desktop):** cabeçalho fixo 56px ("Configurações" + dica de URL) → duas colunas abaixo, **cada uma rola sozinha** (a janela nunca rola): **navegação de seções (240px)** e **coluna de conteúdo** com `max-width: 760px`, **centrada**, gutter `clamp(20px, 4vw, 48px)` e 32px no topo. A navegação tem 16px de respiro à esquerda, então **nada encosta na lateral do app**, expandida (264px) ou recolhida (68px). Regra de implementação: o gutter pertence à coluna de conteúdo e à navegação, nunca à lateral do app.
- **Navegação agrupada** (`role="tablist"` vertical, `aria-orientation="vertical"`, setas ↑↓, `aria-selected`; item ativo com fundo `--ay-accent-soft` + barra de acento, como a lateral do app): **Pessoal** — Aparência, Conta · **Workspace** — Geral, Skills · **Conexões** — MCPs, CLIs. Sem novos valores de URL: `/settings?tab=` continua `appearance | account | workspace | skills | mcps | clis` (padrão `appearance`; inválido cai no padrão). "Geral" = `workspace` (nome da org, papel do usuário e **Membros** como bloco na mesma página, lista somente leitura).
- **Cabeçalho de seção:** `h1` 22px + frase de descrição (≤58ch) + **uma ação primária** à direita ("＋ Nova skill / Novo MCP / Nova CLI"; só dono; **some no vazio, no carregando e no erro** — no vazio o botão vem no cartão de vazio).
- **Linhas de configuração** (`.srow`, dentro de grupo com borda/superfície `--ay-surface`): **rótulo + descrição à esquerda, controle/valor à direita**, mín. 60px. **Aparência:** dois cartões de pré-visualização (`role="radiogroup"`, claro/escuro) no lugar do controle segmentado; o botão de tema do rodapé continua. **Conta:** avatar + nome/e-mail da sessão em linhas só de leitura (sem "Sair" enquanto não houver logout).
- **Listas (Skills, MCPs, CLIs) = tabela** com cabeçalho de colunas e linhas de 64px, tudo clicável (`tabindex=0`, Enter/Espaço): Skills (Skill · Escopo · Arquivos · Agentes), MCPs (MCP · Autenticação · Estado · Agentes; selo "confiável" ao lado da autenticação; **Reconectar/Conectar** inline quando OAuth expirado/pendente), CLIs (CLI · Estado instalada/não instalado/não verificada · Variáveis · Agentes). **Clicar abre o painel de edição** (até 440px, sobrepõe a coluna de conteúdo em vez de encolhê-la, porque a navegação já ocupa espaço) com o formulário preenchido, faixas de estado (MCP conectado/expirado/aguardando; CLI não instalada), **Salvar/Descartar fixos no rodapé do painel** (desabilitados até haver alteração; fechar com alteração pede confirmação) e **zona de perigo "Excluir"** no fim. **Criar = modal.** Segredos sempre **"•••• definido" + Trocar** (com "Cancelar troca"), nunca o valor; CLI com **verificação de binário** ("instalada · caminho · no computador de @agente", "não instalado", "não verificada", "Verificar de novo", verificação ao digitar o comando); MCP com tipo http/stdio, autenticação Nenhuma/Cabeçalho/OAuth (+ Avançado), variáveis secretas e chave **Confiável**; Skill com escopo Todo o workspace/Times/Agentes, seleção de times/agentes, instruções, arquivos de apoio e Importar SKILL.md.
- **Estados por seção:** **vazio** (ícone + título + explicação + botão primário; não-dono vê "Peça ao dono do workspace…" sem botão), **carregando** (skeleton das linhas, `aria-busy`), **erro** (`role="alert"` + "Tentar de novo", mensagem da seção: "Não foi possível carregar os MCPs/CLIs/skills/membros"), **não-dono / somente leitura** (faixa âmbar "Só o dono do workspace cadastra e edita …", sem botão primário, "Reconectar" e "Excluir" ocultos; o painel abre com `fieldset disabled`, faixa "Somente leitura" e só "Fechar").
- **Mobile (≤ 640px):** a lateral do app vira gaveta (☰ no cabeçalho). `/settings` abre a **lista de seções** (grupos como listas agrupadas de 52px com ›); tocar numa seção abre **a seção em tela cheia** com **‹ voltar** no cabeçalho (título = nome da seção). As linhas de configuração empilham (rótulo acima, controle abaixo); tabelas viram **cartões** (nome, subtítulo, selos e "· N agentes" em linhas); o painel de edição ocupa a tela toda com ‹; modais viram **bottom sheet**; toasts ocupam a largura. Em `?tab=` direto no mobile, abre já na seção; sem `tab` abre a lista.
- **Tokens e movimento:** só `--ay-*` (o wireframe usa os nomes curtos mapeados no cabeçalho do CSS); entrada da seção (fade+sobe 8px), painel desliza 28px, item ativo "cresce", `prefers-reduced-motion` respeitado; alvos ≥ 28px.
- **Wireframe:** barra no topo com **Seção · Estado (Normal/Vazio/Carregando/Erro) · Perfil (Dono/Membro) · Tela (Desktop/Mobile lista/Mobile seção) · Tema · Lateral recolhida · painel e modal de exemplo**; aceita atalho por hash (ver tabela §2).

## Configurações → Modelos de IA (passo 15 · 02, wireframe `08`)

- **Onde:** grupo Workspace, depois de Skills (`/settings?tab=models`). Ação primária: **＋ Novo provedor** (só dono).
- **Quem usa:** duas linhas. **Agentes** = seleção do provedor padrão, salva ao escolher (como o fuso). **Decisões entre
  agentes** = resumo + **Configurar**, que abre o painel (quem decide, modelo, confiança mínima, tempo limite, testar).
- **Provedores:** tabela Provedor · Serve para · Agentes. Criar = modal; editar = painel. O tipo não muda depois de
  criado. Chave sempre "•••• definido" + **Trocar**; trocar o endereço pede a chave de novo. **Testar conexão** mostra o
  motivo que o provedor deu. Excluir avisa quantos agentes voltam ao padrão.
- **Vazio:** explica que os agentes usam o login do Claude no computador. **Membro:** vê tudo, sem editar.
- **Agente:** nas telas de criar e configurar, o campo **Provedor** fica antes do modelo. Com provedor compatível, o
  modelo vira texto livre; seguindo um padrão compatível, o modelo vem do provedor e o campo fica desativado.

## Configurações — redesenho (desvios aceitos do wireframe 08)

- **Membros sem papel:** a lista de membros mostra avatar + nome (e "você" no membro atual); a API não expõe papel por membro, então o wireframe com papel/tag por linha não se aplica.
- **Colunas de Skills:** "Escopo" (tag Workspace/Times/Agentes) e "Alcance" (quem usa: "Todos os agentes", "2 times"), no lugar da coluna "Agentes" do wireframe, para o cabeçalho coincidir com o conteúdo.
- **Fuso horário (passo 9 · 06):** Geral → Workspace ganha a linha “Fuso horário” depois de “Seu papel” (select com zonas IANA; o dono troca e salva ao escolher, membros só leem), com a dica de que rotinas já criadas não mudam; o wireframe mostra só o valor.
- **☰ na barra do shell:** no mobile o menu da gaveta fica na topbar do shell, não no cabeçalho de Configurações; o cabeçalho da seção só traz "‹ voltar".
- **Breakpoint:** o layout mobile (lista de seções → seção, cartões, painel em tela cheia) vale até **767px**, o mesmo da gaveta (`lib/drawer.ts`), e não 640px; no mobile o painel de edição é `position: fixed` acima da topbar.
- **Painel de edição:** foco entra no painel ao abrir, Esc fecha (confirma se houver alterações), Tab fica preso e o foco volta à linha de origem; trocar de linha com alterações pendentes pede confirmação. Em somente leitura, "Avançado" (Client ID) do MCP OAuth fica fora do fieldset desabilitado e vai ao fim do formulário.

## Catálogo de conectores (passo 8 · fatia 06, `09-catalogo-conectores.html`)

> Contrato: `docs/specs/passo-8/00-contratos.md` §9. Complementa o redesenho 08: as seções **MCPs** e **CLIs** viram uma só, **Conectores**. Pedido do dono: MCPs/CLIs comuns já vêm pré-configurados; o owner só instala (CLI) e conecta.

- **Decisão: unificar em "Conectores"** (grupo Conexões da navegação, um item). Motivos: o catálogo mistura os dois tipos e o mesmo serviço aparece como MCP e como CLI (GitHub: MCP + `gh`) — lado a lado o dono compara e escolhe; o objetivo é "achar o serviço", não "achar o tipo"; evita duas galerias quase iguais e dois botões de personalizado. O tipo continua visível (selo `MCP`/`CLI` no cartão) e há filtro **Todos / MCP / CLI** (segmentado) + busca por texto. Em "Todos" a galeria é agrupada em **MCPs** e **CLIs**.
- **URL:** `/settings?tab=connectors` (filtro opcional `&kind=mcp|cli`). Valores antigos `tab=mcps` e `tab=clis` continuam válidos e abrem Conectores já filtrados (`kind=mcp` / `kind=cli`); inválido cai no padrão. Dono/membro, painel e modais seguem o 08.
- **Galeria "Disponíveis" (topo):** grade de cartões (≥228px; 1 coluna no mobile): monograma colorido (placeholder do `iconKey`), nome, selo do tipo, descrição (2 linhas), **selo de estado** e **ação**. Estados: **Conectado** (ou **Pronto** quando não há autenticação) → _Abrir_; **Expirado** → _Reconectar_; **Instalado · não encontrado na máquina** (CLI sem binário no runner) → _Abrir_; **Não adicionado** → _Conectar_ (MCP só OAuth: adiciona e abre o login direto), _Adicionar_ (CLI, MCP com token/opcional). Cartão instalado inteiro é clicável (abre o painel). Busca sem resultado: "Nada encontrado" + atalho para conector personalizado.
- **Adicionar CLI (modal; bottom sheet no mobile):** 3 passos. **1 Instalar:** seletor macOS/Linux, comando sugerido copiável ("Copiar" → toast), aviso de que o Agents Yard **nunca executa** o comando, **verificação ao vivo** do binário no computador do runner (verificando → "instalada · caminho" / "não encontrado" + **Verificar de novo**; dá para adicionar mesmo sem encontrar). **2 Credencial:** campo do preset (ex.: `GH_TOKEN`, rótulo, ajuda e link "Onde pegar ↗") ou, quando o preset tem `loginHint`, escolha entre "Usar um token" e "Já fiz login na máquina" (mostra `gh auth login` copiável; nada guardado). **3 Opções:** _Confiável_ (desligado por padrão) e, para `gh`/`glab`, faixa "Pode ser credencial Git de time dev". Botão primário: "Adicionar gh" (desabilitado enquanto o token está vazio no modo token).
- **Adicionar MCP:** bloco "O que será adicionado" com campos fixos (URL/transporte ou comando) **somente leitura** (🔒, borda tracejada). **OAuth:** botão **Conectar** direto no cartão (abre o login do provedor; toast + loading; sem formulário). **GitHub** (OAuth _ou_ PAT): modal com escolha "Entrar com o GitHub (recomendado)" / "Token de acesso pessoal" (campo + "Onde pegar"). **Context7:** chave de API **opcional**.
- **Painel do preset instalado** (mesmo painel do 08; tela cheia no mobile): cabeçalho com monograma, faixa de estado (conectado / expirado + Reconectar / binário não encontrado), **"Definido pelo catálogo"** (campos fixos somente leitura), _Nome exibido_ editável, CLI: "Binário na máquina" + **Verificar de novo** + "Como instalar" (aberto se não encontrado), **Segredos** como "•••• definido" + **Trocar** (ou "Usa o login já feito na máquina"/"Autenticado por OAuth"), _Confiável_, **Agentes que usam** (lista; vazio explica onde ligar), Salvar/Descartar fixos e zona de perigo **Remover** (volta ao catálogo como "Não adicionado"; apaga os segredos).
- **Conectores personalizados (abaixo):** tabela do 08 unificada (Conector · Tipo MCP/CLI · Estado · Agentes), botão **＋ Personalizado** no cabeçalho do bloco (modal com tipo MCP/CLI; formulários completos = 08). Vazio próprio ("Nenhum conector personalizado" + botão). Campos de personalizado são todos editáveis (ao contrário dos presets).
- **Estados:** nada adicionado (galeria toda "Não adicionado" + personalizados vazio), **carregando** (cartões skeleton + linhas skeleton, `aria-busy`), **erro** (`role="alert"` + "Tentar de novo"; mensagem do catálogo e dos personalizados separadas), **membro** (faixa âmbar; vê o catálogo e os estados, instalados com **Ver** abrem o painel somente leitura, não instalados mostram "Só o dono adiciona"; sem botões de adicionar/Personalizado), **mobile ≤767px** (lista de seções → seção; cartões 1 coluna; painel em tela cheia; modais bottom sheet), **claro/escuro**. Preset instalado uma vez por org (409 no back): depois de instalado o cartão nunca mais oferece "Adicionar".
- **Implementação (web):** a verificação ao vivo mostra "instalada" sem o caminho do binário (a API devolve só instalada/ausente/desconhecida). CLIs com `loginHint` **e** credencial Git (`gh`, `glab`) abrem em "Já fiz login na máquina"; as demais, em "Usar um token". Em ＋ Personalizado o tipo (MCP/CLI) troca o formulário no próprio modal (o modal é remontado). O filtro Todos/MCP/CLI também filtra a tabela de personalizados; a busca só filtra o catálogo. A tabela de personalizados mantém o botão Conectar/Reconectar nas linhas OAuth e não repete a coluna "Variáveis" do 08.
- **Desvio aceito (passo 8 · fatia 07, CLI confiável):** o wireframe 09 não tem seleção de agentes na instalação nem aviso de vínculo. Implementado: (1) nos modais de adicionar (CLI e MCP) um grupo de checkboxes "Agentes que vão usar" (multi, `fieldset`+`legend`, mesmo padrão `ay-chk` do Novo time), **nenhum marcado por padrão** — marcar o Yardie sem o dono pedir daria acesso a um conector confiável (roda sem aprovação) sem decisão explícita; se _Confiável_ está ligado e ninguém foi escolhido, faixa âmbar avisa. Envia `agentIds` (erro 400 `invalid_agent_ids` vira toast e mantém o modal). (2) Conector **confiável sem agentes vinculados** (`linkedAgentIds` vazio) mostra o selo âmbar "Sem agentes" no cartão e na linha de personalizados e, no painel, a faixa "Confiável, mas nenhum agente usa este conector" com ação **Vincular agentes** (modal com checkboxes dos agentes ainda não vinculados). A contagem de agentes das linhas passa a usar `linkedAgentIds`.
- **Wireframe:** barra no topo — Seção · Filtro · Estado · Perfil · Tela · Abrir (modal CLI gh / CLI com token vercel / MCP com token Context7 / MCP OAuth+PAT GitHub / painel instalado / ＋ Personalizado) · Tema · Lateral recolhida. Dados são exemplo; URLs, comandos e links "Onde pegar" são conferidos na implementação contra a documentação oficial (item sem confirmação sai do catálogo).

## Rotinas, prazos, regras e skills (passo 9 · fatia 00, `10-rotinas-regras.html`)

- **Lateral:** item **Rotinas** (ícone ↻) em “Trabalho”, logo abaixo de Tarefas; rota `/routines`, detalhe `/routines/:id`. Fuso exibido é o da organização.
- **Lista:** tabela (Rotina · Gatilho · Responsável · Próxima execução · Hoje/teto · Status) com ações por linha: **pausar/retomar** (⏸/▶) e **rodar agora** (⚡, desligado se pausada). Uma ação primária: **＋ Nova rotina**. Selo “teto atingido” quando hoje = teto.
- **Decisão (aprovada pelo dono do produto, 2026-12-10):** criar rotina vira assistente de etapas dentro do modal (1 Gatilho · 2 Destino · 3 Tarefa, com limites e acompanhamento · 4 Revisão, cartões grandes, barra de progresso, Voltar/Continuar; tela cheia no mobile); a edição no painel continua como formulário.
- **Criar = modal; editar = painel direito** (mesmo formulário, 4 blocos): 1 Gatilho (segmentado **Agenda** — presets Todo dia / Dias úteis / Toda segunda / Personalizado cron, horário, fuso, próximas 3 execuções, aviso “disparo perdido roda uma vez”; **Webhook** — URL única copiável, segredo revelável **uma única vez** (“Gerar agora”/“Girar segredo” com confirmação), formato GitHub/Genérico, filtro por evento em chips, aviso de conteúdo externo não confiável; **Evento do app** — tarefa criada/concluída/impedida/atrasada com filtro time/agente/responsável, mensagem em canal com palavra-chave, membro adicionado a time, aviso de laço de 3 níveis), 2 Destino (canal/DM), 3 Modelo de tarefa (título, descrição, critérios, responsável agente/time), 4 Teto diário (24) e acompanhamento padrão.
- **Detalhe:** resumo (6 fatos), URL/segredo do webhook, modelo de tarefa, abas **Disparos** (data, origem, tarefa com link, status; inclui “ignorado: teto/laço”) e **Entregas do webhook** (últimas 50: HTTP, assinatura ok/recusada, resultado).
- **Tarefa:** formulário (modal) ganha **Prazo** (data + hora, opcional; lembrete 1 h antes; vencida avisa o criador) e **Acompanhamento** (Padrão / Ao vivo / Check-ups 5·15·30·60 min / Só resultado). Selos `⏰ vence em 1 h` (âmbar) e `⚠ atrasada` (perigo); painel da tarefa mostra linha do lembrete/escalonamento.
- **Painel do agente (abas em segmentado):** **Perfil** (acompanhamento padrão do agente), **Regras** (contador x/50 + barra, nova regra com contador 0/500, lista com texto, autor, origem — Aprovação negada / Conversa / Pedido ao agente —, data; editar no próprio item, apagar com confirmação; estado cheio 50/50 desabilita adicionar; vazio), **Skills** (skills da org com liga/desliga por agente; **＋ Nova skill** em modal: subir pasta/.zip com validação do `SKILL.md` ou editor de SKILL.md).
- **Chat:** aprovação negada abre formulário no cartão com **Lembrar como regra** (campo pré-preenchido, editável, contador) → cartão “negado” com link “Ver regras”; modo **check-ups** (cartões de check-up por intervalo; no app sem “n de N”, ver decisões abaixo); modo **só resultado** (faixa “acompanhamento silencioso” + cartão e estado terminal da tarefa; aprovações continuam; o resultado completo fica no painel da tarefa); mensagens de **lembrete de prazo** e **prazo vencido** (selo atrasada).
- **Permissões (R10/R11; o contrato vence o wireframe):** só o **dono** cria/edita/pausa/roda rotinas e cadastra/liga skills; **qualquer membro** adiciona regras e cria tarefas com prazo, mas **editar ou apagar uma regra é só do dono da organização ou do autor da regra** (os botões ficam ocultos para os demais; o servidor responde 403).
- **Decisões da implementação web do agente (passo 9 · 05):**
  - **Origem das regras:** `human_message` (mensagem ou resposta de pergunta no chat e o formulário da aba usam o mesmo endpoint) aparece como **Conversa**; não existe origem “Manual” nem uma origem própria para resposta de pergunta (o banco só aceita `approval_denial`, `human_message`, `tool`, `add_rule`).
  - **Check-ups sem “n de N”:** o resumo é por intervalo e o total não é conhecido de antemão (a tarefa pode terminar a qualquer momento); o selo mostra “check-up · a cada N min” e o cartão não numera.
  - **Upload de skill por seletores de arquivo/pasta** (“Escolher arquivo .zip” / “Escolher pasta”) no lugar de arrastar e soltar do wireframe: funciona com teclado e leitor de tela e não depende de eventos de arrastar.
  - **Ordem das abas do agente:** a aba **Regras** fica logo depois de **Skills** (Perfil, Ferramentas, Conexões, Skills, Regras, Memória, Conversas, Atividade, Configurações), preservando as abas dos passos anteriores; o wireframe mostra só Perfil / Regras / Skills.
  - **Acompanhamento no canal:** em check-ups e só resultado, a execução da tarefa mostra apenas aprovações, perguntas e erro, mais a faixa “acompanhamento silencioso”; passos e mensagens intermediárias continuam completos nos detalhes da tarefa (Atividade). Os eventos de passo de tarefa já não vão ao canal em tempo real; o filtro da web cobre também o histórico recarregado.
  - **Resultado final no painel da tarefa:** em `result_only`, o canal mostra o cartão da tarefa e o estado terminal dela (concluída, impedida ou cancelada); o resultado completo fica no painel da tarefa, não é repetido como mensagem do agente no canal. Em silêncio (check-ups e só resultado) nenhuma mensagem do agente aparece no canal, nem a final; a âncora “Tarefa: …” e as mensagens do sistema continuam (check-ups só no modo check-ups). **Exceção (decisão do time):** mensagem enviada pelo agente com `send_message` numa tarefa (selo “via tarefa”) é o entregável da tarefa e aparece no canal em qualquer modo, inclusive só resultado e check-ups; o que o modo oculta é a transcrição da execução.
  - **Modais de criação e configuração (decisão do usuário, 2026-12-10, formato misto):** os modais seguem o acabamento do assistente de rotina. **Assistente em etapas** (com barra de progresso, uma pergunta por tela e revisão final) nas criações com várias decisões: agente, time, tarefa, conexão MCP, conexão CLI, conector e skill. **Tela única com o mesmo acabamento** (hierarquia, espaçamento, botões primários e estados de erro e carregamento) nos simples: novo canal, nova DM, nova pasta, mover arquivo, upload, avatar e confirmações. O assistente vira um componente compartilhado, extraído de `RoutineForm`, em vez de ficar embutido em cada tela.
  - **Mapa dos modais de criação (2026-12-10, formato misto aplicado):** **assistente em etapas** para criações com decisões: agente, time, tarefa (Básico · Responsável · Prazo e acompanhamento · Revisão), MCP e CLI (Configurar · Revisar), instalação de conector do catálogo (CLI: instalar · credencial · opções; MCP: acesso · opções), skill (2 etapas) e rotina. **Tela única com o mesmo acabamento** (texto de apoio, rodapé e erro padrão): nova mensagem (DM), avatar, pasta, mover, enviar arquivo, vincular agentes, segredo, confirmações e skill de agente (duas origens, sem decisão em sequência). O resumo da última etapa usa a lista `ay-review` (componente `ReviewRows`).
  - **Exibição da tarefa no canal (decisão do usuário, 2026-12-10):** campo `como mostrar` em tarefa e rotina, com quatro modos. **Enquanto executa** (`running`): card ao criar, acompanhado até concluir; a transcrição segue o modo de acompanhamento. **Só ao concluir** (`done`): card só na conclusão. **Mensagem de conclusão** (`message`): linha “Tarefa concluída: …”, sem card. **Não mostrar** (`hidden`): nada no canal. Padrão: tarefa criada pelo agente no chat = `running`; manual e rotina = `hidden` (a rotina escolhe o seu). Em `done`, `message` e `hidden` a transcrição da execução fica oculta, como em só resultado. **Impedimentos** (aprovação, pergunta, bloqueio) aparecem sempre no bloco da execução no canal, em qualquer modo, e no painel da tarefa.
  - **Skills do agente:** a aba não deixa tirar o último agente de uma skill de escopo “Agentes” (o servidor recusa lista vazia com 400); o aviso manda trocar o escopo em Configurações → Skills.
- **Decisões da implementação web de rotinas (passo 9 · 04; o contrato do back-end vence o wireframe, v1):**
  - **Fuso só exibido:** o formulário mostra o fuso da rotina (o da organização) e não o edita; o fuso da organização se altera em Configurações → Geral.
  - **Só a próxima execução:** não existe “próximas 3 execuções”; a lista e o detalhe mostram apenas `nextRunAt`.
  - **Teto na lista, contagem no detalhe:** a lista mostra “teto N/dia”; “hoje X / N” e o selo “teto atingido” aparecem só no detalhe, onde os disparos do dia já estão carregados.
  - **Destino é só canal:** sem DM; “Sem destino” é a alternativa. Canal apagado ou privado (fora da lista de quem vê) aparece como “canal indisponível”.
  - **Sem modelos `{{campo}}`:** o título, a descrição e os critérios da tarefa são texto fixo; o corpo do webhook entra como contexto **não confiável** da tarefa, e o evento do app como contexto.
  - **Acompanhamento da rotina:** só **Ao vivo**, **Check-ups** (5·15·30·60 min) e **Só resultado**; não há “Padrão do responsável”.
  - **Dono = responsável:** a rotina pertence a quem executa a tarefa (agente ou time); não há campo de dono separado.
  - **Agenda semanal com seletor de dia (R6):** em vez de “Toda segunda”, o preset **Toda semana** tem seletor do dia da semana; os presets viram cron explícito.
  - **Origem da tarefa:** a tarefa criada por rotina mostra “Criada por uma rotina”, sem o nome da rotina.
  - **Formato do webhook (GitHub / Genérico):** seletor **só informativo** no formulário, não é enviado nem gravado: troca a ajuda sobre quais cabeçalhos configurar (a rotina aceita os dois). O botão de criar do webhook é **Criar e gerar segredo**.
  - **Edição sem perder o que foi digitado:** o formulário do painel é chaveado pelo id da rotina; um refetch em tempo real só o atualiza quando não há edição pendente. O patch só leva `cronExpression` quando a agenda mudou (o servidor recalcula a próxima execução a cada envio).
  - **Rodar agora com teto:** o servidor responde 202 com disparo `skipped`; a tela avisa o motivo (“ignorado: teto diário”) em vez do toast de sucesso.
  - **Evento do app com vários eventos:** o formulário edita um evento, mas os demais eventos do filtro (rotina criada por API) são preservados ao salvar até a pessoa escolher outro evento.
  - **Tempo real:** além de `routine.updated`/`routine.run`, o evento `webhook.delivery` (`{orgId, routineId, deliveryId, status}`, também para entregas recusadas) revalida a lista de entregas da rotina.
  - **Acessibilidade:** as listas são tabelas ARIA com cabeçalhos de coluna expostos; no celular cada campo do cartão leva o próprio rótulo; erros e dicas dos campos se ligam por `aria-describedby`; no detalhe a ordem de títulos é h1 → h2.
- **Mobile (≤640px):** lateral em gaveta, tabelas viram cartões, painel em tela cheia com voltar, modais em folha de baixo.

## Fuso horário da organização (passo 9 · fatia 06)

- **Onde:** Configurações → Geral, grupo Workspace, como linha `.srow` **"Fuso horário"** logo abaixo de Papel: rótulo + dica à esquerda, `select` à direita (mobile: empilha). Opções = `Intl.supportedValuesOf('timeZone')` mais UTC e o fuso salvo, em ordem alfabética.
- **Quem muda:** todos leem; só o dono altera (membro vê o select desabilitado). **Salva ao escolher** (como o tema), com toast "Fuso horário atualizado."; erro vira faixa `role="alert"` com mensagem mapeada (403 só dono, 400 inválido, genérico) e o select volta ao valor salvo.
- **Dica:** "Rotinas novas usam este fuso… Rotinas já criadas mantêm o fuso que tinham." Mudar o fuso nunca reescreve rotinas existentes.
- **Formulário de rotina:** a dica sob o horário mostra o fuso real ("Fuso da organização: America/Sao_Paulo (Configurações → Geral).") em vez de só "usa o fuso da organização".
- **Origem do fuso:** hoje a org só nasce pelo seed (cadastro está desligado), que usa `SEED_TIMEZONE` (padrão `America/Sao_Paulo`). Quando houver cadastro/onboarding, o web envia `Intl.DateTimeFormat().resolvedOptions().timeZone` e o servidor valida (IANA, senão UTC) com `resolveTimeZone` de `@agents-yard/db`.

> Passo 10: o cartão Playwright saiu do catálogo (wireframe 09); o navegador nativo do agente o substitui.

## Navegador e desktop do agente (passo 10 · fatia 00, `11-navegador-desktop.html`)

> Contrato: `docs/specs/passo-10/00-contratos.md`. Wireframe: aba do agente, painel Tela, banner de ajuda, aprovações do desktop e barra fixa.

- **Aba "Navegador e desktop"** no painel do agente, **entre Regras e Memória** (Perfil, Ferramentas, Conexões, Skills, Regras, Navegador e desktop, Memória, Atividade). Cartão **Navegador**: interruptor, faixa sobre logins no perfil (senhas nunca passam pelo agente nem são gravadas pelo servidor), **Domínios permitidos** (chips; "ações livres" por domínio) e **Limpar perfil…** (botão de perigo com confirmação; 409 mostra faixa "está usando o navegador agora"). Cartão **Desktop**: interruptor, faixa de risco, **Apps permitidos** (chips), status de Acessibilidade e Gravação de Tela, **Como conceder**, **Verificar de novo** e estado do runner. Só o dono altera; membro vê tudo em `fieldset disabled`. **Perfis no wireframe:** **Dono** (tudo); **Quem iniciou a execução** (Assumir controle e Parar, vê o desktop; **não** aprova desktop nem altera a aba de configuração, que fica `fieldset disabled`); **Outro membro** (sem Assumir nem Parar, imagem do desktop oculta). Aprovar/Negar e a aba de configuração são só do dono.
- **Estados da aba:** normal, permissões faltando, desligado, **runner off-line**, **Chromium não instalado** (faixa com `runner browser-install`), **sem suporte (não-macOS)**, carregando (`aria-busy`), erro (`role="alert"` + "Tentar de novo"), membro.
- **Assistente (modal):** 1 instalar o Chromium, 2 permissões do macOS (explica que o macOS concede ao app que inicia o runner) com atalhos "Abrir Acessibilidade ↗" e "Abrir Gravação de Tela ↗". Só explica; nunca concede.
- **Painel "Tela":** coluna direita (abaixo da conversa no mobile) com imagem ao vivo (~2 fps, reduzida), segmentado **Navegador | Desktop** quando o run tem as duas sessões (senão, selo do tipo), estado, **Assumir controle**, **Parar** (perigo, visível a dono e a quem iniciou a execução, também no mobile) e, ao assumir, **Devolver ao agente** com dica "o que você digita não é gravado". Estados: agente controla, pedido de ajuda, **ajuda expirou (execução falhou com `help_timeout`)**, assumi controle, desktop assumido, **409 outro controla**, **conexão perdida (devolução automática)**, desktop, **sessão expirando**, **sessão expirada**, **permissão revogada na sessão**, **aprovação negada**, **aprovação expirou**, **carregando**, sem sessão.
- **Controle do navegador (passo 10 · fatia 05, R7/R8):** em sessão `browser` o painel Tela ganha, **acima da imagem**, uma **faixa de abas** (título como texto, truncado com reticências; **×** fecha; **+** abre nova; aba ativa com fio de acento no topo) e uma **barra de endereço** (voltar, avançar, recarregar e campo de URL; **Enter** envia `goto`). Título e URL vêm da web: sempre texto escapado, nunca HTML nem link (o wireframe tem uma aba com `<b>Oferta!</b>` para mostrar isso). Só **quem controla** edita e clica; agente controlando ou outro espectador vê tudo em **leitura** (controles a 40%, campo sem foco, selo "Só leitura"; dica "Para navegar… use Assumir controle"). **Outro membro controlando** mostra o selo "Maria controla". O teclado digitado na barra **não** vai à página (dica sob o painel). **Erro** inline logo abaixo da barra (`role="alert"`, campo com borda de perigo, × para dispensar): `domain_not_allowed` → "Domínio fora da lista permitida", `invalid_url` → "Endereço inválido. Use http ou https.", `tab_not_found` → "Aba não encontrada. Ela já foi fechada.", `last_tab` → "Não dá para fechar a última aba". O cabeçalho mostra **~2 fps** observando e **até 10 fps** com alguém controlando (R1).
- **Tela cheia de quem controla:** o painel embutido, ao assumir, ganha **Ampliar tela**. A tela cheia é um overlay `position:fixed` sobre a janela (fundo `inert`; no wireframe, `absolute` dentro da moldura para caber no mobile) com **barra superior** (selo "**Você controla**" com ponto pulsante em `--ac`, "Renato está pausado", **Minimizar tela**, **Devolver ao agente**, **Parar**; borda inferior em `--ac`, ao contrário da barra do desktop, que é de perigo), faixa de abas e barra de endereço (só browser), **imagem ajustada à janela sem cortar** (letterbox, proporção preservada, cliques mapeados como no embutido) e rodapé com fps e dica. O desktop tem a mesma tela cheia, sem abas nem endereço. Foco: ao abrir vai para a barra superior; ao minimizar volta a **Ampliar tela**; Devolver e Parar também fecham o overlay (o primeiro devolve o controle; o segundo encerra a sessão). **Mobile:** a barra superior quebra em duas linhas (selo + Minimizar; Devolver e Parar em largura total, alvos de 36px), abas rolam na horizontal, o erro ocupa a largura toda. Estados novos na barra do wireframe: **Assumi · erro na barra**, **Tela cheia**, **Tela cheia · erro**, **Outro controla (leitura)**, **Desktop · tela cheia** (hash `#scr=live&lv=full|fullerr|mineerr|othctl|deskfull&vp=mobile`). As abas e o campo de endereço do wireframe são interativos (trocar, fechar, + nova; Enter: `exemplo.org` navega, outro domínio dá erro; fechar a última aba dá `last_tab`).
- **Banner de ajuda:** faixa âmbar (`role="alert"`) com o **nome do agente** ("Renato pede ajuda"), o motivo rotulado "escrito pelo agente (não confiável)" e **Assumir controle** (só dono/quem iniciou).
- **Aprovação do desktop (modal):** só o **dono** decide (membro vê desabilitado com aviso). O motivo vem rotulado "escrito pelo agente (texto não confiável)". Opções em rádio: **15 minutos (pré-selecionada)**, **1 hora**, **Até o fim da execução**. **Atalho perigoso:** diálogo sem seletor de duração, "Aprovar esta ação"/"Negar", também só do dono (variante membro: `fieldset disabled` e botões desabilitados).
- **Barra fixa "Agente X controlando o desktop":** acima do cabeçalho em **todas as telas** enquanto houver sessão; fundo neutro com borda de perigo e texto `--fg`; **aparece só enquanto houver sessão de desktop ativa** (some ao terminar), com estado "expirando" quando restar ≤ 60 s, ponto pulsante, tempo restante e **Parar** como `.btn.dan` (alvo ≥ 32px). Propostas de token (≥ 4.5:1 sobre `--bg`, `--s1` e `--s2`): `--ay-fg-subtle` (usado em dicas e textos secundários; hoje 3.34:1 no escuro e 4.36:1 no claro) e `--ay-danger` do tema claro; o wireframe ilustra com `#8f979b`/`#5f666a` e `#b3261e`.
- **Ordem de foco:** barra do desktop (Parar) → conteúdo → painel Tela (Assumir/Devolver → Parar); modais prendem o foco, Esc fecha e devolve o foco ao gatilho; foco visível de 2px; alvos ≥ 32px.
- **Mobile:** moldura `.stage.phone` (≤ 767px); modais viram bottom sheet; a barra quebra linha mas mantém Parar visível; painel Tela abaixo da conversa.
- **Wireframe:** barra no topo (Tela · estado da aba · tela ao vivo · viewport · perfil dono-ou-iniciador/outro membro · diálogos · tema); atalho por hash (`#scr=live&lv=help&vp=mobile&own=false&open=appr`).

## Caixa de atendimento (GUI-62, `12-caixa-de-atendimento.html`)

- **Rota `/atendimento`**, item "Atendimento" na barra lateral para todos (o WhatsApp segue só do dono). Spec:
  `docs/specs/whatsapp/05-caixa-de-atendimento.md`.
- **Lista:** métricas de 7 dias no topo (dono), filtros em pílulas com contagem (Abertas, Esperando, Resolvidas,
  Minhas, Atrasadas), linhas com prazo ("Responder em 20 min" ou selo vermelho "Atrasada há 10 min" + borda
  esquerda vermelha), responsável (ícone de pessoa ou de agente) e até 3 etiquetas.
- **Conversa:** mesmas bolhas e caixa de envio do WhatsApp; à direita (300 px) o painel com estado em 3 botões,
  responsável (select com Pessoas e Agentes, só o dono), primeira resposta, etiquetas, resumo ao resolver e notas
  internas (fundo amarelo claro, "Só o time vê. Nunca vai para o contato.").
- **Responsivo:** até 1100 px o painel vira bloco acima da conversa, aberto por "Detalhes"; até 767 px lista e
  conversa se alternam.
