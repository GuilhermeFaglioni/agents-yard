# Passo 12 · Fatia 18 — Catálogo de conectores por categoria (GUI-39)

## Objetivo

O dono pediu "vários conectores, de produtividade, de dev, de agenda, de academia etc., separados por
categoria". O catálogo tinha 9 presets agrupados só por tipo (MCP ou CLI). Esta fatia amplia o catálogo com
servidores reais, dá a cada preset uma categoria e uma origem, deixa a tela navegar por categoria e liga ou
desliga o conector por agente direto no painel do preset.

## Decisões (autonomia delegada pelo dono)

- **Categorias fixas, em ordem**: `productivity` (Produtividade), `development` (Desenvolvimento), `calendar`
  (Agenda), `health` (Saúde e academia), `communication` (Comunicação), `design` (Design), `research`
  (Pesquisa e dados), `finance` (Finanças e vendas), `storage` (Arquivos). A ordem e os rótulos vivem no
  engine (`connectorCategories`) e no i18n da web.
- **Só endpoints conferidos** em documentação oficial em 18/12/2026 (lista na issue). Servidor remoto
  oficial primeiro; sem ele, servidor local (stdio, `npx`/`uvx`) conhecido. Presets da comunidade ficam com
  `source: 'community'` e a tela mostra "Comunidade". Nada de URL com chave na query.
- **Nada finge que funciona.** `presetSetup(preset)` diz o que falta:
  - `ready`: OAuth com registro dinâmico (um clique) ou sem autenticação;
  - `credentials`: precisa de token/chave que a pessoa cola;
  - `oauth-app`: o fornecedor não aceita registro dinâmico (Google Workspace, Slack, Asana, Box, HubSpot,
    Dropbox): a pessoa informa o client ID (e o secret) de um app OAuth próprio;
  - `local-login`: servidor local que pede um login único no computador do agente (comando em `localLogin`);
  - `restricted`: o fornecedor só libera clientes aprovados (Figma).
    Tudo que não é `ready` aparece como "Precisa de configuração", com a nota do preset.
- **App OAuth próprio**: a instalação aceita `oauthClient: { clientId, clientSecret? }` só para presets
  `oauth-app` e grava no mesmo lugar dos MCPs personalizados (`oauth_client_id`, segredo cifrado). Presets com
  `oauthScopes` (Google) mandam `scope` na URL de autorização.
- **Por agente**: o painel do preset instalado lista os agentes com um interruptor; o dono liga e desliga
  usando as rotas existentes (`PUT /agents/:id/mcp-servers` e `/cli-tools`). Quem não é dono só vê a lista.
- Sem migração: categoria e origem são do preset estático, não do banco.

## Requisitos

- R1. Todo preset tem `category` (uma das 9) e `source` (`official` | `community`).
- R2. O catálogo cobre no mínimo produtividade, desenvolvimento, agenda, saúde e academia e comunicação, com
  pelo menos 3 presets em cada; todas as 9 categorias têm ao menos um preset; total ≥ 45.
- R3. `presetSetup` classifica cada preset como descrito acima.
- R4. `GET /connectors/catalog` devolve `category`, `source`, `setup` e a nota de cada preset.
- R5. Instalação de preset `oauth-app` exige `oauthClient.clientId`; outros presets recusam `oauthClient`.
- R6. Preset stdio instala com `transport = stdio`, comando e argumentos do preset e env cifrado.
- R7. A tela navega por categoria com contagem, agrupa por categoria em "Todas", e a busca vale dentro da
  categoria.
- R8. O painel do preset liga e desliga o conector por agente.
- R9. Todo texto novo existe em PT-BR e EN-US.

## Critérios de aceite

- A1: toda chave é única, toda categoria é uma das 9 e toda origem é `official` ou `community` (R1).
- A2: cada uma das 9 categorias tem preset; as 5 pedidas têm ≥ 3; total ≥ 45 (R2).
- A3: preset HTTP tem URL `https://` sem segredo na query; preset stdio usa `npx` ou `uvx` e não leva
  segredo nos argumentos; preset da comunidade não é `oauth-app` (R1, R2).
- A4: `presetSetup` devolve `ready` para OAuth com registro dinâmico e para sem autenticação,
  `credentials` para token obrigatório, `oauth-app`, `local-login` e `restricted` conforme o preset (R3).
- A5: a rota do catálogo devolve `category`, `source` e `setup` (R4).
- A6: instalar preset `oauth-app` sem `oauthClient` dá 400 `oauth_client_required`; com ele grava o client ID;
  `oauthClient` em preset comum dá 400 `invalid_body` (R5).
- A7: instalar preset stdio grava `stdio`, comando e argumentos do preset (R6).
- A8: a URL de autorização leva `scope` quando o preset tem `oauthScopes` (R5).
- A9: a tela mostra os filtros de categoria com contagem; escolher uma mostra só os presets dela; "Todas"
  agrupa por categoria na ordem fixa; a busca respeita a categoria (R7).
- A10: o cartão mostra "Comunidade" e "Precisa de configuração" quando cabe; preset `oauth-app` abre o
  formulário (não conecta direto) e envia `oauthClient` (R3, R5).
- A11: o painel do preset mostra um interruptor por agente; o dono liga e desliga; sem ser dono, só a
  lista (R8).
- A12: as chaves novas de i18n existem nas duas línguas (R9).

## Fora desta fatia

- Ícones reais por marca (segue o monograma colorido).
- Instalar `node`/`uv` no computador do agente (a nota do preset avisa).
- Categoria nos MCPs e CLIs personalizados.
