# Passo 7 — Agentes que enxergam e alcançam mais

**Meta:** dar aos agentes um espaço de arquivos comum, ferramentas escolhidas por agente, conexões MCP
externas e memória própria que persiste entre conversas.

**Origem:** testes reais do passo 6 — o Revisor não achava o README/changelog (pastas isoladas); todos os
agentes têm as mesmas ferramentas, sem web nem serviços externos; agente esquece o que foi dito.

## Decisões propostas (aguardam aprovação do dono do produto)

| Tema | Proposta |
|---|---|
| Arquivos do workspace | Uma pasta por org na máquina do runner: `RUNNER_HOME/workspace/<orgId>`. Montada (`--add-dir` + `allowWrite`) em **toda** execução de agente da org; cwd do agente continua a pasta dele. Estrutura livre (o time cria subpastas). Pasta da tarefa continua existindo para rascunhos da tarefa. |
| Tela "Arquivos" | Item na lateral (abaixo de Tarefas). Árvore + visualizador (texto/markdown/imagem), subir (≤ 10 MB), baixar, criar pasta, renomear, apagar (dono e membros). Os arquivos ficam no runner: o servidor pede ao runner pelo protocolo (`fs.list/read/write/delete/mkdir/move`), com caminho confinado à pasta. Sem runner online → tela mostra "computador desconectado". |
| Links no chat | Caminho do workspace citado numa mensagem (`workspace/…` ou caminho absoluto dentro dela) vira link que abre o arquivo no painel. |
| Ferramentas por agente | `agents.tools` = lista entre `Read, Glob, Grep, Write, Edit, Bash, WebFetch, WebSearch`. Padrão de agente novo e dos existentes: `Read, Glob, Grep, Write, Edit, Bash` (como hoje). Aprovação humana continua para `Bash/Edit/Write`; `WebFetch/WebSearch` sem aprovação. Verificação continua só leitura (ignora a lista). Editável no painel do agente (dono). |
| MCPs | Cadastro da org (dono): nome, tipo `http` (URL + cabeçalhos) ou `stdio` (comando + args + env). Segredos (cabeçalhos/env) cifrados no servidor (`SECRETS_KEY`, AES-GCM), nunca devolvidos à web (só "•••• definido"). Cada agente escolhe quais MCPs usa. No turno, o servidor envia ao runner os MCPs do agente já decifrados; o runner os junta ao `mcp-config` ao lado da ponte `yard`. Ferramentas de MCP externo pedem aprovação humana por padrão; o dono pode marcar um MCP como "confiável" (sem aprovação). |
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
