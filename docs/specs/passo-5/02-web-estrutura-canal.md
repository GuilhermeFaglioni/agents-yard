# Fatia 02 — Estrutura, canal e login (F1, F2, login de F5)

**Dono:** Claude Sonnet 5.5. **Branch:** `passo-5-02-web`. **Referência obrigatória:** `docs/design/README.md` (§4–§10),
`docs/design/wireframes/01-canal.html`, `05-estados-chat.html`, `04-login-mobile.html` (só o login),
`docs/design/instrucoes-agente-principal.md` (checklist). Independe da fatia 01.

## Requisitos

- **R1 (F1)** `AppShell` (janela sem rolagem, regiões com rolagem própria), lateral recolhível (seções, estados de agente,
  badges, modo 68px, tecla `[`, tooltips, ⌘K para ir a canal/agente/tarefa), `SidePanel` com abas e preferência salva,
  componentes base (`Modal`, `Dialog`, `Toast`, `Skeleton`, `Button` com loading, `SegmentedControl`, `Switch`, `Tag`),
  tokens de movimento e `prefers-reduced-motion`. Avatares de agente = `AgentAvatar`.
- **R2 (F2)** Canal conforme 01 e 05: cabeçalho fixo (membros em pilha, "Nova tarefa" primário, `▥`), lista com rolagem
  própria, composer fixo; "Nova tarefa"/"Transformar em tarefa" em Modal (formulário atual adaptado — campos novos de
  responsável/subtarefas ficam para a fatia 03); "Configurar canal" e "Membros" como abas do painel; cartões de
  aprovação ("Ver detalhes" inline), pergunta, tarefa, selos, "X está trabalhando…", falha, offline, toasts.
- **R3** Login conforme 04 (cartão de vidro, loading, erro com tremor).
- **R4** Páginas `/tasks` e `/agents` existentes só migradas para o shell novo (sem redesenho; isso é a fatia 03), sem
  regressão funcional.
- **R5** Manter toda a lógica de estado do chat (ordem estrutural de blocos, silêncio, delegação, tarefas) e seus testes.
## Critérios de aceite

- **A1** A janela não rola em nenhuma tela (teste: `document.scrollingElement` sem overflow; só a lista rola).
- **A2** Modal: Esc, clique fora, foco preso e devolvido; abrir "Nova tarefa" com a lista rolada mostra o modal visível.
- **A3** Painel: abrir/fechar, abas, preferência persistida, não cobre a lista.
- **A4** Lateral: recolher/expandir (`[`), estados de agente, badge de pendências, ⌘K navega.
- **A5** Estados do canal (vazio, carregando com skeleton, erro) e do 05 renderizados.
- **A6** Checklist de design completo no relatório, com cada item marcado e capturas comparando com o wireframe.
## Verificação

`bun run typecheck && bun run lint && bun run test`; conferência visual pelo orquestrador contra os wireframes.
