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
- **R7.** O runner cria um segredo aleatório novo por turno e o inclui somente no `input` fixo dos hooks `Elicitation` e `PostToolUse`. Antes de encaminhar a chamada `mcp.call`, valida o segredo em tempo constante e remove o campo. Chamadas de modelo aos nomes reservados, ou hooks sem o segredo, são recusadas. O segredo não aparece em logs, eventos, banco, prompt nem nos argumentos públicos da ferramenta. O arquivo de settings permanece inacessível às ferramentas `Read` e `Bash` dentro do sandbox.
- **R8.** A elicitation usa um tipo interno de aprovação diferente de qualquer nome de ferramenta MCP (`__yard_internal_mcp_elicitation__`). Gravação, consumo, política, retomada e tela verificam igualdade exata com esse tipo; não inferem o tipo por sufixo de ferramenta real. A mudança não exige migração.
- **R9.** O cartão separa dados fixos do texto externo e identifica o conector, a ferramenta em execução quando conhecida com certeza, e que a mensagem foi escrita pelo conector. Para formulário booleano, mostra o nome do campo e o valor que será enviado (`sim`). Título e descrição do campo são texto simples, limitados e tratados como não confiáveis. A tela mantém PT-BR e EN-US e segue `docs/design/README.md`, `docs/design/instrucoes-agente-principal.md`, `docs/design/wireframes/05-estados-chat.html` e `design/design-system.md`.
- **R10.** O aviso `PostToolUse` correlaciona o resultado da elicitation com a chamada quando o hook fornecer identificador. Sem identificador, o aviso é condicional (“só se este resultado disser que a confirmação foi recusada ou cancelada…”) e não é consumido, porque outra chamada do mesmo conector pode terminar antes. Com desfechos diferentes, devolve aviso neutro que não atribui recusa à pessoa.
- **R11.** Compatibilidade entre runner e servidor antigo/novo nunca aceita sem decisão humana. O protocolo não muda de versão nem de esquema. O runner novo exige seu segredo local nos hooks e o servidor continua exigindo um cartão explícito; nomes reservados sem segredo são recusados. Nenhum caminho de fallback converte ausência de confirmação em `accept`.
- **R12.** O prazo de confirmação é 230 s no gateway, 240 s no hub, 245 s no hook e 300 s no runner. Só o `mcp.call` autenticado da elicitation recebe o prazo ampliado; chamadas comuns permanecem em 30 s. O timeout de inatividade do turno precisa ser maior que 245 s; seu padrão atual é 10 min. Fim de turno, cancelamento e queda do runner cancelam a espera e expiram atomicamente o cartão ainda pendente.
- **R13.** Decisão humana e expiração disputam uma transição condicional única no banco. Só a transição vencedora de `pending` pode ser observada como decisão. Um cartão `approved` só causa retorno `accept` enquanto a chamada autenticada continua ativa; perda de conexão entre a persistência e a entrega pelo WebSocket pode impedir a entrega, e essa é a limitação residual documentada.

- **R14.** O servidor reconhece o hook autenticado pelo id do quadro `mcp.call` (`hook:<turno>-<n>`), montado pelo runner só depois de conferir o segredo. O agente não controla esse id, então um runner antigo não consegue autenticar um pedido forjado. O conteúdo da chamada nunca serve de prova.
- **R15.** O cartão só pode ser decidido enquanto a chamada que o criou espera a resposta neste processo do servidor. Prazo do hub vencido, fim do turno, queda do runner e reinício do servidor invalidam o cartão na hora: a decisão seguinte é recusada e ele expira.

- **R16.** Formulário com um único campo de texto com opções (`enum` com `enumNames`, ou `oneOf` com `const`/`title`) que inclua `ALLOW_ONCE` vira uma aprovação. É o formato dos servidores do Google Workspace ([guia](https://developers.google.com/workspace/guides/mcp-elicitation)). Aprovar envia sempre `ALLOW_ONCE`; opções permanentes (`ALLOW_*_ALWAYS`) nunca são enviadas nem oferecidas. O cartão mostra a pergunta do campo e um rótulo fixo do Yard ("Permitir uma vez"); os rótulos do conector não aparecem, porque poderiam dizer o contrário do valor. Lista sem `ALLOW_ONCE`, repetida, com `enum` e `oneOf` juntos ou com restrição desconhecida é cancelada. Anotações do esquema que não mudam a resposta (`$schema`, `$id`, `$comment`, `additionalProperties`, `default`) são ignoradas.
- **R17.** A mensagem do conector preserva quebras de linha e aparece como texto simples, sem os sinais de negrito e com só o texto dos links (nada fica clicável). Pedido cancelado pelo sistema antes de a pessoa poder responder diz que foi cancelado, não que expirou.

## Critérios de aceite

- **A1 (R1, R3):** teste do runner confirma que os hooks são gerados somente para MCPs externos do turno, usam `yard.permission`, encaminham mensagem/esquema e não alteram o protocolo. Regressão: sem o hook, o caso reproduzido continua respondendo `cancel`.
- **A2 (R2, R3, R8):** testes do gateway confirmam cartão pendente com nome do MCP e mensagem, espera pela decisão e retorno `accept` com `{}` ou com a propriedade booleana `true`. A aprovação genérica da ferramenta não satisfaz esse cartão; uma ferramenta MCP real com nome `agents_yard_elicitation` não consome a aprovação.
- **A3 (R4, R5, R12, R13):** testes confirmam `decline` para negação explícita; `cancel` para timeout/cancelamento/formato não suportado; nenhum caso aceita sem ação da pessoa; expiração vence atomicamente a decisão tardia; o hook posterior distingue negação explícita de confirmação não recebida.
- **A4 (R5, R6, R9):** teste web confirma dados fixos do conector e da ferramenta conhecida, atribuição explícita da mensagem ao conector, mensagem como texto, campos booleanos e valor `sim`, rótulos PT-BR/EN-US e negação direta sem a opção de memorizar regra.
- **A5 (R1–R5, R7, R11, R12):** com Claude Code real (`claude -p`, `claude-haiku-5-5`) e MCPs falsos stdio e HTTP, comprovar aceitar e negar, com pelo menos uma decisão após 45 s; uma tentativa do modelo de chamar `yard.permission` com nome reservado é recusada. Encerrar todos os processos iniciados.
- **A6 (R1, R11):** `packages/protocol/schema/frames.schema.json` e a versão do protocolo ficam sem mudança. Teste cobre runner novo com servidor antigo e runner antigo com servidor novo e comprova que nenhum dos caminhos retorna `accept` sem decisão humana.
- **A7 (R7):** teste do runner comprova segredo aleatório distinto por turno, presente apenas no input fixo dos hooks, comparado em tempo constante, removido antes do envio, recusando ausência/erro; teste do sandbox comprova que `Read` e `Bash` não conseguem ler o arquivo de settings nem o segredo. Busca/teste comprova ausência do segredo em logs, eventos e banco.
- **A8 (R10):** teste do gateway comprova correlação por id quando disponível, aviso condicional sem id, e aviso neutro quando há desfechos diferentes sem correlação. Teste com hooks simultâneos não atribui recusa errada.
- **A9 (R12):** teste de integração atravessa hub e gateway com relógio falso: uma chamada comum expira em 30 s; uma elicitation autenticada continua pendente após 30 s e recebe a decisão humana aos 45 s; seus prazos internos mantêm a ordem 230 < 240 < 245 < 300 s sem o timeout de inatividade do turno encerrá-la.

- **A11 (R16):** teste do gateway usa o formato publicado pelo Google (`approval_choice`, `enum` + `enumNames`): o cartão nasce pendente, mostra a pergunta e identifica a opção, aprovar devolve `ALLOW_ONCE` mesmo quando há opções "sempre", negar devolve `decline`; lista sem `ALLOW_ONCE` é cancelada.
- **A12 (R17):** teste web confirma mensagem sem marcação Markdown nem link clicável, e que pedido cancelado por formato não diz que expirou.

- **A10 (R15):** teste do gateway comprova que, com a execução ainda `running`, aprovar depois da queda ou do reinício é recusado e o cartão expira; teste do hub comprova que a queda do runner encerra a chamada.

## Interfaces e pontos de teste

- `runner/executor.go`: configura os hooks e seu segredo na configuração isolada por turno.
- `apps/server/src/index.ts` e `packages/engine/src/gateway/gateway.ts`: recebem os sinais especiais pelo `mcp.call` já existente; criam e resolvem aprovações na tabela atual.
- `apps/web/src/components/ApprovalCard.tsx` e `apps/web/src/i18n/passo8.ts`: apresentam a mensagem de forma segura e localizada.
- Testes: `runner/executor_test.go`, `packages/engine/src/gateway/gateway.test.ts`, integração do servidor e `apps/web/src/components/passo10.approval.test.tsx`.
- Integração do timeout: `apps/server/src/machines/hub.test.ts`, usando o hub real com gateway e timers falsos.

## Decisões

- Um MCP em stdio roda como processo local do mesmo usuário e pode ler o arquivo de settings, como qualquer arquivo desse usuário. Risco aceito: é um programa que o dono instalou, o máximo que consegue é pôr o nome de outro conector num cartão ou ocupar a única vaga de confirmação da execução, e nada é aceito sem a pessoa.

- A solicitação MCP recebe um segundo cartão mesmo quando a política de ferramentas já liberou a chamada. Elicitation é uma pergunta do servidor sobre aquela ação e não pode ser inferida da permissão geral para usar o MCP.
- (2026-12-27) Escolha com `ALLOW_ONCE` passou a ser aceita: a exclusão no Google Agenda real chegava assim e era cancelada sem a pessoa ver. "Permitir sempre" fica de fora porque gravaria no Google uma permissão que o Yard não mostra nem revoga.
- O suporte inicial cobre apenas confirmação vazia ou booleana, que o cartão atual representa sem formulário novo. Outros campos e modo URL são cancelados com explicação.
- O prazo cresce só para uma chamada de elicitation autenticada: gateway 230 s < hub 240 s < hook 245 s < runner 300 s (o limite existente de cinco minutos). O timeout de inatividade padrão do turno é 10 min; o runner também impõe mínimo de 260 s quando há MCP externo para a espera humana não encerrar o turno. Chamadas comuns preservam 30 s.
- A decisão e a expiração usam atualização condicional de um cartão pendente dentro da transação que bloqueia a run. O gateway retorna a decisão ao hub, que a escreve no WebSocket se o runner e o turno ainda estiverem ativos. Como não há confirmação de entrega ponta a ponta no protocolo atual, uma queda de conexão no intervalo após a gravação e antes da escrita pode deixar um cartão aprovado sem `accept` recebido; nesse caso o turno é cancelado e não há nova tentativa automática.
- O nome `__yard_internal_mcp_elicitation__` é um marcador interno que não segue o formato de nomes MCP encaminhados (`mcp__servidor__ferramenta`). Não se acrescenta coluna ou migração.
