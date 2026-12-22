# Passo 3 — O time (vários agentes, chefe e repasses)

**Meta:** sair de um agente fixo para um **time configurável**: criar e editar agentes pela interface,
escolher quem participa de cada canal, ter um **chefe** que assume mensagens sem menção e repassa a
quem for mais adequado, e agentes **chamando uns aos outros** com limite contra loops.

## Decisões

| Tema                       | Decisão                                                                                                                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agentes                    | CRUD pela interface (dono da org): nome, @handle, descrição curta, instruções, modelo, esforço, avatar                                                                                                                       |
| Bot do workspace           | O Yardie vira o **bot do workspace** (`role = 'workspace_bot'`, um por org, não pode ser apagado). É o chefe padrão                                                                                                          |
| Chefe do canal             | Opcional por canal (`channels.chief_agent_id`, precisa ser membro do canal). Sem chefe → bot do workspace                                                                                                                    |
| "Agentes respondem sempre" | Opção por canal, desligada por padrão. Ligada: mensagem de pessoa **sem menção a agente** aciona o chefe do canal → senão o bot do workspace. Chefe de time fica para quando existir time                                    |
| Repasse                    | Por **@menção na resposta**: mensagem de agente que menciona outro agente do canal aciona esse agente (o chefe recebe o elenco do canal no prompt)                                                                           |
| Silêncio                   | Ferramenta nativa `stay_silent` (ponte MCP): o chefe conclui sem mensagem quando é papo entre pessoas. Execução `done`, sem erro `empty_reply`                                                                               |
| Anti-loop                  | `hop` da cadeia: mensagem de agente com `hop ≥ 4` não aciona ninguém e o servidor posta mensagem de sistema "limite de repasses". Agente nunca aciona a si mesmo; o mesmo agente não é acionado duas vezes pela mesma cadeia |
| Esforço                    | Por agente (`agents.effort`), enviado no turno (protocolo v4) → `--effort`. Some a env `CLAUDE_EFFORT`                                                                                                                       |
| Canais                     | Criar canal e gerenciar membros (pessoas e agentes) pela interface                                                                                                                                                           |

## Entra

1. **Dados:** `agents.description`, `agents.effort`, `agents.role`; `channels.chief_agent_id`,
   `channels.agents_always_reply`; `messages.root_message_id` (raiz da cadeia); seed do bot do workspace.
2. **Protocolo v4 e runner:** `agent.effort` no turno → `--effort`.
3. **Motor:** roteamento (menção → agentes; sem menção + opção → chefe), repasse entre agentes, anti-loop,
   elenco do canal no prompt, `stay_silent`.
4. **Servidor:** rotas de agentes, canais e membros; eventos em tempo real de canal/agente alterado.
5. **Web:** página de agentes, criar canal, painel do canal (membros, chefe, opção), mensagens de sistema,
   indicação de repasse.

## Fica para depois

Times como conceito (e chefe de time), DMs, threads, tarefas com critério de aceite, outros cérebros,
memória/skills por agente, rotinas, orçamento.

## Pronto quando

- Crio `@revisor` pela interface com Haiku/low, adiciono ao `#geral` e `@revisor oi` responde com esse modelo.
- Com "agentes respondem sempre" ligada, "alguém revisa o README?" aciona o chefe, que repassa a `@revisor`,
  e o revisor responde. "bom dia, pessoal" não gera mensagem de agente.
- Dois agentes que se mencionam em ciclo param no limite de repasses com mensagem de sistema.
- Testes sem rede; teste real de ponta a ponta pelo orquestrador.
