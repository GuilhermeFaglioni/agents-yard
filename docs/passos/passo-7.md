# Passo 7 — Agentes que enxergam e alcançam mais

**Meta:** dar aos agentes um espaço de arquivos comum, ferramentas escolhidas por agente, conexões MCP
externas e memória própria que persiste entre conversas.

**Origem:** testes reais do passo 6 — o Revisor não achava o README/changelog (pastas isoladas); todos os
agentes têm as mesmas ferramentas, sem web nem serviços externos; agente esquece o que foi dito.

## Decisões propostas (aguardam aprovação do dono do produto)

| Tema | Proposta |
|---|---|
| Escopos de arquivos | Três raízes na máquina do runner, `RUNNER_HOME/orgs/<orgId>/`: **Workspace** (`workspace/`, todos os agentes da org leem e escrevem), **Times** (`teams/<teamId>/`, ambiente do time) e **Agentes** (`agents/<agentId>/`, a pasta própria do agente — a que já existe hoje, migrada). |
| Montagem por execução | Toda execução monta: workspace + pasta própria + pastas dos times de que o agente é membro/líder. cwd: tarefa de time (árvore cuja raiz é atribuída a um time) → **ambiente do time**; demais → pasta própria. Pasta da tarefa (`tasks/<root>`) continua para rascunhos. |
| Ambiente do time | O ambiente do time é persistente e compartilhado: o repo é clonado uma vez, dependências e caches (`node_modules`, venv, etc.) ficam lá e servem a todas as tarefas e membros. Variáveis de cache (`npm_config_cache`, `PIP_CACHE_DIR`, `BUN_INSTALL_CACHE_DIR`…) apontam para `teams/<teamId>/.cache`. Campo "Instruções do ambiente" no time (ex.: "repo em ./app; rode `bun install` só se o lockfile mudar") vai no prompt de quem roda no time. Concorrência: duas execuções do mesmo time mexendo nos mesmos arquivos ao mesmo tempo é possível; nesta versão o prompt do líder orienta dividir por arquivo/pasta e o motor serializa execuções de **escrita** do mesmo time? → ver pergunta em aberto. |
| Tela "Arquivos" | Item na lateral (abaixo de Tarefas). Seletor de raiz (Workspace · Times · Agentes) + árvore + visualizador (texto/markdown/imagem), subir (≤ 10 MB, a revisitar), baixar, criar pasta, renomear, apagar. Os arquivos ficam no runner: o servidor pede ao runner pelo protocolo (`fs.list/read/write/delete/mkdir/move`), com caminho confinado à raiz. Sem runner online → "computador desconectado". Pastas `.git`, `node_modules` e `.cache` aparecem recolhidas e só leitura. |
| Links no chat | Caminho do workspace citado numa mensagem (`workspace/…` ou caminho absoluto dentro dela) vira link que abre o arquivo no painel. |
| Ferramentas por agente | `agents.tools` = lista entre `Read, Glob, Grep, Write, Edit, Bash, WebFetch, WebSearch`. Padrão de agente novo e dos existentes: `Read, Glob, Grep, Write, Edit, Bash` (como hoje). Aprovação humana continua para `Bash/Edit/Write`; `WebFetch/WebSearch` sem aprovação. Verificação continua só leitura (ignora a lista). Editável no painel do agente (dono). |
| MCPs | Cadastro da org (dono): nome, tipo `http` (URL + cabeçalhos) ou `stdio` (comando + args + env). Segredos (cabeçalhos/env) cifrados no servidor (`SECRETS_KEY`, AES-GCM), nunca devolvidos à web (só "•••• definido"). Autenticação do MCP http: nenhuma, cabeçalho fixo (token/API key) ou **OAuth** (OAuth 2.1 + PKCE, com descoberta de metadados do servidor MCP e registro dinâmico de cliente quando suportado; senão client id/secret informados). O dono clica "Conectar", autoriza no provedor, o servidor guarda access/refresh token cifrados e renova sozinho; status "conectado / expirado — reconectar". Cada agente escolhe quais MCPs usa. No turno, o servidor envia ao runner os MCPs do agente já decifrados; o runner os junta ao `mcp-config` ao lado da ponte `yard`. Ferramentas de MCP externo pedem aprovação humana por padrão; o dono pode marcar um MCP como "confiável" (sem aprovação). |
| Memória do agente | `agents.memory` (texto, ≤ 8000 caracteres) entra no system prompt ("Sua memória: …"). Ferramenta da ponte `update_memory {mode:'append'|'replace', text}`; passo `memory_updated` visível. Dono edita/limpa a memória no painel do agente (aba Memória). |
| Protocolo | v7: `turn.addDirs` passa a incluir o workspace; `turn.mcpServers[]`; mensagens `fs.*` servidor↔runner. Runner v6 recusado no `hello`. |

## Fatias
0. **Contratos + wireframe** (orquestrador + Sonnet): `docs/specs/passo-7/00-contratos.md`,
   `docs/design/wireframes/07-arquivos-agente.html` (tela Arquivos, abas Ferramentas/MCP/Memória do agente,
   Configurações → MCPs).
1. **01 workspace back + runner** (Luna): pasta, montagem, protocolo `fs.*`, rotas de arquivos.
2. **02 ferramentas + memória back** (Luna): `agents.tools`, `agents.memory`, `update_memory`, prompt.
3. **03 MCP back + runner** (Luna): cadastro cifrado, vínculo, envio no turno, aprovação. Depois do 01 (protocolo v7).
4. **04 web arquivos** (Sonnet): tela Arquivos, links no chat. Depois do 01.
5. **05 web agente + MCP** (Sonnet): abas Ferramentas/MCP/Memória, Configurações → MCPs. Depois do 02/03.
6. Revisão (Gemini) + teste real.

## Pronto quando
- Salvo `README.md` na tela Arquivos; "@revisor revise o README.md do workspace" → ele lê e responde.
- Ligo WebSearch no Renato; "pesquisa a versão atual do Bun" responde com fonte; agente sem web não consegue.
- Cadastro um MCP http (ex.: um servidor de teste local) e ligo no Yardie; ele usa a ferramenta com aprovação.
- "Yardie, lembra que meu nome é Guilherme" → `update_memory`; numa conversa nova ele sabe meu nome.
- Testes sem rede verdes; paridade Go↔TS do protocolo v7.
