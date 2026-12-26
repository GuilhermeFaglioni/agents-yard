# Passo 15 · 02 — Provedores de IA pela tela

## Objetivo

O dono cadastra, em Configurações → **Modelos de IA**, os provedores que a organização usa e escolhe quem usa cada
um: os **agentes** e a **camada de decisão** das conversas entre agentes (specs 12·22 e 12·23). Antes, os agentes
usavam só o login do Claude no computador e a camada só existia por variáveis de ambiente.

Telas: `docs/design/README.md`, wireframe `docs/design/wireframes/08-configuracoes.html` (seção Modelos de IA) e o
checklist de `docs/design/instrucoes-agente-principal.md`.

## Decisões

- **Um cadastro só.** O provedor tem tipo, chave e, quando preciso, endereço e modelo. O tipo diz para que serve:

  | Tipo                   | Agentes | Decisão | Chave       | Endereço | Modelo padrão |
  | ---------------------- | ------- | ------- | ----------- | -------- | ------------- |
  | `anthropic`            | sim     | sim     | obrigatória | não      | opcional      |
  | `claude_subscription`  | sim     | não     | obrigatória | não      | não           |
  | `anthropic_compatible` | sim     | sim     | opcional    | sim      | obrigatório   |
  | `openai_compatible`    | não     | sim     | opcional    | sim      | obrigatório   |
  | `jev`                  | não     | sim     | obrigatória | não      | opcional      |

- **Os agentes continuam no Claude Code.** Ele fala só o protocolo da Anthropic; DeepSeek, OpenRouter e outros
  entram por endereço compatível. DeepSeek e OpenRouter são atalhos de preenchimento da tela, não tipos novos.
  Codex e outros motores ficam fora.
- **Precedência do agente:** escolha do agente (`provider` ou `machine`) → padrão da organização → login do
  computador. O modelo do agente vale quando ele escolheu o provedor; se só herda um provedor compatível, vale o
  modelo do provedor (um nome de modelo do Claude não existe lá).
- **Precedência da decisão:** o que está na tela (`rules` ou `provider`) → `env` (variáveis do servidor, como antes).
- **Chave:** cifrada com `SECRETS_KEY`, nunca devolvida, nunca em log. Trocar o endereço exige informar a chave de
  novo: a chave salva nunca é enviada a um endereço diferente do que foi cadastrado com ela.
  Pela API, trocar a chave de um provedor com endereço exige mandar o endereço junto.
- **Endereço:** `https`, ou `http` só para endereço local. Quando o servidor chama o endereço (decisão e teste),
  destino privado é recusado sem `MCP_ALLOW_PRIVATE_NETWORK=1`, a mesma regra dos MCPs. Sem redirecionamento.
- **Protocolo v12.** `turn.provider` muda quem paga o turno. Um runner antigo ignoraria o campo e gastaria o login
  do computador em silêncio, por isso o v11 é recusado no `hello`. A implantação atualiza servidor e runner juntos.
- **Ambiente do Claude Code:** com provedor, o runner tira do ambiente as credenciais de modelo herdadas e põe só
  as do provedor. O sandbox nega essas variáveis aos comandos do Bash (`sandbox.credentials.envVars`). O
  `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` não serve: no Linux ele desliga a proteção padrão das pastas de credenciais.
- **Custo:** com `anthropic`, o uso vira `source: api` com o custo informado pelo Claude Code, e os orçamentos passam
  a contar. Com `anthropic_compatible` o custo fica zero, porque o cálculo do Claude Code usa preços do Claude.
- **Trocar de provedor começa sessão nova** (o histórico vai no prompt), porque a sessão guarda dados do anterior.

## Fora de escopo

- Provedor por time; usar a camada em outros pontos; provedor da busca semântica; lista de modelos do provedor.
- Modelo de reserva do orçamento por provedor: o nome informado é usado como está.

## Requisitos

- **R1** Migração 0070: `model_providers`, `model_settings` (uma linha por org) e, em `agents`,
  `model_provider_mode` (`default` | `machine` | `provider`) com `model_provider_id`.
- **R2** Rotas em `/api/orgs/:orgId`: `GET /model-providers` (membro; sem chave), `POST /model-providers`,
  `PATCH|DELETE /model-providers/:id`, `POST /model-providers/test`, `PATCH /model-settings` (dono).
- **R3** Validação por tipo conforme a tabela, nome único na org e as regras de endereço e chave.
- **R4** Apagar um provedor devolve ao padrão, na mesma transação, tudo que o usava.
- **R5** O teste faz uma chamada real e mínima e devolve o motivo da falha, com a chave removida do texto.
- **R6** `createAgent`/`updateAgent` aceitam `modelProviderMode` e `modelProviderId`, só de provedor da mesma org que
  serve para agentes.
- **R7** `executeRun` resolve o provedor e envia `turn.provider`; chave ilegível falha o turno com
  `provider_rejected`, sem cair no login do computador.
- **R8** O runner monta o ambiente por tipo, limpa o herdado, redige a chave e classifica recusa como
  `provider_rejected`.
- **R9** A camada de decisão é resolvida por organização a cada conversa; falha do provedor cai nas regras e é
  registrada no log sem a chave.
- **R10** Tela com seção própria, painel de edição, modal de criação e escolha no formulário do agente.

## Critérios de aceite

- **A1** Banco: unicidade do nome por org, tipos e modos válidos, `provider` exige id. (R1)
- **A2** Dono cria, edita e apaga; membro só lê; outra org não enxerga; a chave não aparece em nenhuma resposta e
  fica cifrada no banco. (R2)
- **A3** Validação por tipo; `http` público e endereço com usuário e senha são recusados; trocar endereço sem chave
  dá `key_required`. (R3)
- **A4** Apagar devolve agentes, padrão e decisão ao estado sem provedor. (R4)
- **A5** Teste: sucesso, recusa do provedor com o motivo e sem a chave, endereço privado bloqueado. (R5)
- **A6** Agente não aceita provedor de outra org nem tipo que não serve a agentes. (R6)
- **A7** Turno: herda o padrão da org, respeita a escolha do agente e o login do computador; modelo conforme a
  precedência; trocar de provedor não retoma a sessão. (R7)
- **A8** Chave ilegível falha com `provider_rejected` e o cérebro não é chamado. (R7)
- **A9** Runner: ambiente certo por tipo, sem credencial herdada, variáveis negadas no sandbox, chave redigida, custo
  por tipo, recusa classificada. (R8)
- **A10** Handshake v11 recusado; `turn.provider` chega ao runner como no schema. (R7, R8)
- **A11** Decisão: usa o provedor da org; `rules` ignora o ambiente; `env` mantém o de antes; falha cai nas regras. (R9)
- **A12** Tela: lista, vazio, carregando, erro, somente leitura; criar no modal, editar no painel; chave só
  "•••• definido"; testar mostra o motivo; escolha dos agentes e da decisão salva. (R10)
- **A13** Formulário do agente escolhe provedor e troca o campo de modelo conforme o tipo. (R10)
