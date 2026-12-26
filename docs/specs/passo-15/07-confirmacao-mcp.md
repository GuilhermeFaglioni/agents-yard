# Passo 15 · 07 — Confirmação pedida por um servidor MCP

## Causa provada

O Claude Code instalado nesta máquina é 2.1.354. A reprodução usou só servidores MCP falsos e `claude-haiku-5-5`.

- Em stdio e HTTP, o `initialize` do Claude anuncia `capabilities.elicitation.form` e o MCP falso recebe `elicitation/create`.
- Sem hook, o Claude Code em `-p` responde imediatamente `{ "action": "cancel" }`. O servidor falso então devolve `The user declined the confirmation request.`; nenhuma resposta da pessoa foi enviada.
- Na mesma execução stdio, o servidor `yard` recebeu `tools/call permission` para `mcp__calendar__delete_event` e devolveu `behavior: allow`. Depois disso, a elicitation ainda foi cancelada. Com o MCP permitido pela configuração, não houve pedido de permissão da ferramenta, mas a elicitation também foi cancelada.
- Com hook `Elicitation` do tipo `mcp_tool` chamando `yard.permission`, o Claude Code encaminhou nome do servidor, mensagem, modo e esquema (serializado como JSON) ao hook; a resposta `accept` chegou ao MCP falso. Um hook `PostToolUse` separado consegue incluir contexto na conversa; `additionalContext` devolvido pelo hook `Elicitation` não chega ao modelo.
- A ferramenta falsa tinha `destructiveHint: true`. A elicitation continuou sendo um pedido distinto. A reprodução não usa OAuth.

O defeito é a falta de uma ponte entre `elicitation/create` e Agents Yard. `--permission-prompt-tool mcp__yard__permission` atende apenas pedidos de permissão de uso de ferramentas. Uma permissão da ferramenta já aprovada, ou a confiança no servidor, não responde à elicitation.

## Objetivo

Levar a confirmação síncrona do MCP à conversa do Agents Yard e devolver ao servidor a decisão feita pela pessoa.

## Fora de escopo

- Mudar a versão ou o esquema do protocolo runner/servidor.
- Abrir automaticamente URL de elicitation.
- Construir um formulário genérico com campos editáveis.
- Acessar ou executar um conector real de agenda.

## Requisitos

- **R1.** Para cada MCP externo habilitado no turno, o runner configura um hook `Elicitation` que encaminha a solicitação ao servidor `yard` pela ferramenta de permissão já existente. O mesmo fluxo usa `PostToolUse` para explicar o resultado ao agente quando a confirmação não recebeu uma resposta explícita. As chamadas usam os quadros `mcp.call` já existentes.
- **R2.** Formulário vazio e formulário com uma única propriedade booleana viram uma aprovação do Agents Yard. O cartão identifica o servidor e mostra a mensagem recebida como texto puro. Aprovar responde `accept` e, no caso booleano, devolve `true`; negar responde `decline`.
- **R3.** A aprovação da ferramenta externa e a elicitation são decisões diferentes. Mesmo com o MCP confiável ou a chamada da ferramenta aprovada, a elicitation cria seu próprio cartão. Não há aceitação automática por escopo, YOLO ou aprovação anterior.
- **R4.** URL, esquema malformado, campos fora do suporte, texto inválido, pedido duplicado, limite atingido, encerramento da execução ou prazo vencido nunca viram `accept`. A elicitation sem resposta explícita resulta em `cancel`; somente a negação feita no cartão resulta em `decline`.
- **R5.** A mensagem e o esquema recebidos do MCP são dados não confiáveis: texto simples, sem execução, Markdown ou interpretação como instruções, com limites de tamanho. Um hook posterior informa ao agente se a pessoa negou no Yard ou se nenhuma confirmação chegou, para que ele não atribua uma recusa inexistente à pessoa.
- **R6.** O cartão reutiliza `ApprovalCard`, os eventos e a decisão atuais. Negar a confirmação MCP não oferece salvar uma regra. Mensagens fixas da tela usam PT-BR e EN-US.

## Critérios de aceite

- **A1 (R1, R3):** teste do runner confirma que os hooks são gerados somente para MCPs externos do turno, usam `yard.permission`, encaminham mensagem/esquema e não alteram o protocolo. Regressão: sem o hook, o caso reproduzido continua respondendo `cancel`.
- **A2 (R2, R3):** testes do gateway confirmam cartão pendente com nome do MCP e mensagem, espera pela decisão e retorno `accept` com `{}` ou com a propriedade booleana `true`. A aprovação genérica da ferramenta não satisfaz esse cartão.
- **A3 (R4, R5):** testes confirmam `decline` para negação explícita; `cancel` para timeout/cancelamento/formato não suportado; nenhum caso aceita sem ação da pessoa; o hook posterior distingue negação explícita de confirmação não recebida.
- **A4 (R5, R6):** teste web confirma mensagem do servidor como texto, nome do MCP, rótulo localizado e negação direta sem a opção de memorizar regra.
- **A5 (R1–R5):** com Claude Code 2.1.354 e o modelo barato, repetir contra MCPs falsos stdio e HTTP; comprovar que aceitar entrega `accept` e que negar entrega `decline`, sem agenda real.
- **A6 (R1):** `packages/protocol/schema/frames.schema.json` e a versão do protocolo ficam sem mudança.

## Interfaces e pontos de teste

- `runner/executor.go`: configura os hooks na configuração isolada por turno.
- `apps/server/src/index.ts` e `packages/engine/src/gateway/gateway.ts`: recebem os sinais especiais pelo `mcp.call` já existente; criam e resolvem aprovações na tabela atual.
- `apps/web/src/components/ApprovalCard.tsx` e `apps/web/src/i18n/passo8.ts`: apresentam a mensagem de forma segura e localizada.
- Testes: `runner/executor_test.go`, `packages/engine/src/gateway/gateway.test.ts`, integração do servidor e `apps/web/src/components/passo10.approval.test.tsx`.

## Decisões

- A solicitação MCP recebe um segundo cartão mesmo quando a política de ferramentas já liberou a chamada. Elicitation é uma pergunta do servidor sobre aquela ação e não pode ser inferida da permissão geral para usar o MCP.
- O suporte inicial cobre apenas confirmação vazia ou booleana, que o cartão atual representa sem formulário novo. Outros campos e modo URL são cancelados com explicação.
- O prazo interno será menor que o timeout atual de cinco minutos do `mcp.call` do runner. O cancelamento continua sendo a saída segura quando o runner ou a execução encerra.
