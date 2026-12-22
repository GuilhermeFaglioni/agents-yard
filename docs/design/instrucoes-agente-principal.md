# Instruções ao agente principal (e a quem implementa telas)

> Cole/entregue este arquivo ao agente principal. Vale para **toda** tarefa que crie ou altere tela,
> componente visual ou estilo em `apps/web` ou `packages/ui`.

## Regra obrigatória

**Antes de implementar ou alterar qualquer tela, consulte a pasta de design. Depois de implementar, confira o
resultado contra ela.** Não implemente tela "de cabeça" nem copie o que já existe no código se o design disser outra coisa.

Fontes de design, **nesta ordem de consulta**:

1. `docs/design/README.md` — decisões, **arquitetura de layout**, **padrões de sobreposição**, hierarquia,
   movimento, estados obrigatórios, regras de implementação e a **lista de mudanças por tela (fatias F1–F5)**.
2. `docs/design/wireframes/*.html` — a referência visual e de interação de cada tela (abra no navegador; são interativos):
   - `01-canal.html` — layout base, lateral, painel direito, modal Nova tarefa, estados do canal
   - `02-tarefas.html` — quadro (por status / por responsável), subtarefas, painel da tarefa
   - `03-agentes.html` — agentes e times, painel de edição, builder de avatar
   - `04-login-mobile.html` — login e comportamento responsivo (360px)
   - `05-estados-chat.html` — selos, aprovação, pergunta, tarefa impedida, verificando, falha, offline, toasts
   - `10-rotinas-regras.html` — **Rotinas** (lista, criar/editar, detalhe com disparos e entregas), prazo e acompanhamento na tarefa, abas **Regras/Skills** do agente, “Lembrar como regra”, check-ups e “só resultado” no chat (passo 9)
   - `08-configuracoes.html` — **Configurações** (navegação lateral por seções, listas MCPs/CLIs/Skills em tabela + painel de edição, estados, mobile); prevalece sobre as abas descritas no 07
3. `design/design-system.md` e `design/tokens.css` / `packages/ui/src/styles/tokens.css` — tokens e componentes
   do design system (cores, raios, sombras, avatar). **Nunca usar cor/medida solta**: só tokens `--ay-*`.
4. `docs/design/pedidos-ao-agente-principal.md` — regras de produto **novas** que as telas assumem e que o
   backend ainda precisa suportar (tarefa sem canal, times com líder, subtarefas, propagação de status).

## Checklist por tela (faça antes de abrir o PR / pedir aprovação)

- [ ] Li o README de design e abri o wireframe correspondente à tela.
- [ ] **Layout:** a janela não rola; só a região de conteúdo rola; cabeçalho e composer fixos; filhos flex/grid
      que rolam têm `min-height:0`.
- [ ] **Sobreposição:** criar = modal centrado; ver/editar = painel lateral direito; confirmar = diálogo pequeno;
      resultado = toast. **Nenhum formulário inline no fluxo da página.**
- [ ] **Hierarquia:** uma ação primária por tela; o resto secundário/fantasma.
- [ ] **Movimento e feedback:** hover/active/foco/loading nos controles; transições de página, modal e painel;
      skeleton no carregamento; `prefers-reduced-motion` respeitado.
- [ ] **Estados:** vazio, carregando, erro, e os específicos da tela (trabalhando, aguardando aprovação, impedida,
      verificando, offline, falha) conforme `05-estados-chat.html`.
- [ ] **Tokens:** só `--ay-*`; avatar de agente = `AgentAvatar` de `packages/ui`; avatar de time = quadrado arredondado.
- [ ] **Acessibilidade:** modal com `role="dialog"`, foco preso e devolvido; abas com `role="tablist"`;
      alvos ≥ 28px.
- [ ] **Testes** cobrem abrir/fechar do painel, modal (Esc/foco), rolagem só no conteúdo e os estados.
- [ ] **Configurações (`/settings`):** nav de seções agrupadas + coluna de conteúdo centrada (≤760px) com gutter nos dois lados da lateral recolhida/expandida; sem SegmentedControl de seções; cabeçalho de seção (título, descrição, 1 ação primária); listas em tabela + painel de edição; vazio/carregando/erro/não-dono; mobile lista → seção com voltar; `?tab=` preservado (conferir `08-configuracoes.html`).
- [ ] **Conectores (`/settings?tab=connectors`, wireframe `09-catalogo-conectores.html`):** seção única MCP+CLI (`tab=mcps|clis` abrem filtrados); galeria "Disponíveis" no topo (cartões: monograma, nome, selo MCP/CLI, descrição, selo de estado Conectado/Pronto/Expirado/Instalado·não encontrado/Não adicionado, ação Conectar/Adicionar/Reconectar/Abrir; membro vê _Ver_/"Só o dono adiciona"); busca + filtro Todos/MCP/CLI; MCP OAuth conecta direto (sem formulário); CLI em modal com comando por SO copiável (nunca executado), verificação ao vivo + "Verificar de novo", credencial do preset ou `loginHint`, _Confiável_ desligado, faixa de credencial Git (`gh`/`glab`); campos fixos do preset somente leitura (🔒); painel do instalado (segredos "•••• definido"/Trocar, agentes que usam, Remover); "Conectores personalizados" abaixo com **＋ Personalizado**; vazio/carregando/erro/não-dono; mobile ≤767px (1 coluna, painel tela cheia, bottom sheet); PT-BR/EN-US.
- [ ] Se a tela depende de regra de backend ainda inexistente (§4 acima), **não improvise**: sinalize e siga
      `pedidos-ao-agente-principal.md`.

## Se o design e a realidade divergirem

- **Não desvie em silêncio.** Se algo no wireframe for inviável ou o código exigir outro caminho, pare, descreva
  o conflito e proponha a alteração ao dono do produto.
- Quando uma decisão de tela mudar (aprovada pelo dono), **atualize no mesmo PR** o wireframe afetado e o
  `docs/design/README.md`. O design em `docs/design/` deve sempre refletir o produto.
- Telas novas (não previstas nos wireframes) **precisam de wireframe antes** de implementar, nesta pasta, seguindo
  os mesmos padrões.

## Para o orquestrador/revisor

- Ao fatiar e escrever spec de qualquer fatia com UI, **cite os arquivos acima** na spec e inclua o checklist.
- Revisão de fatia com UI deve **conferir o checklist** e comparar com o wireframe; divergência sem justificativa
  é achado bloqueante.
- Sugestão de ajuste em `docs/fluxo-implementacao.md`: onde hoje diz "seguindo `design/`", passar a dizer
  "seguindo `docs/design/` (telas e layout) e `design/` (design system)".

## Ordem de implementação recomendada

F1 estrutura de layout e componentes base → F2 canal → F3 tarefas → F4 agentes e times → F5 login/responsivo.
(Detalhes por fatia em `docs/design/README.md`, §9.) F3 e F4 dependem das regras de `pedidos-ao-agente-principal.md`.
