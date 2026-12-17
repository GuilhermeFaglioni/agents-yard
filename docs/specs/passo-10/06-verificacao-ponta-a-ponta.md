# Passo 10 · Fatia 06: verificação de ponta a ponta do navegador (GUI-14)

Origem: issue GUI-14. O navegador do agente (passo 10, merge `8104c9e`) tinha testes por camada, mas nunca
foi visto funcionando com servidor, runner, Chromium e web juntos.

## Objetivo

Abrir uma página pelo runner num run real, ver no painel Tela as abas, a barra de endereço e a tela cheia,
e registrar o resultado com capturas de tela.

## Restrições do ambiente

- Não há chave de modelo na sessão. O run usa um CLI falso no lugar do Claude Code (`CLAUDE_BIN`), que
  chama `browser_open` pela ponte MCP do runner como o modelo faria.
- A sessão só tem saída de rede pelo proxy do ambiente. O proxy anti-SSRF do runner conecta direto ao IP
  resolvido, então uma página pública não abre aqui. A página é servida em `127.0.0.1`.
- O Chromium do container é a revisão 1243; o playwright-core fixado (1.57.0) espera a 1200. O roteiro
  aponta `PLAYWRIGHT_BROWSERS_PATH` para links com o nome esperado.

## Requisitos

- **R1 · loopback só em desenvolvimento.** O runner aceita `RUNNER_DEV_BROWSER_LOOPBACK=1`, que libera
  apenas IPs de loopback no proxy anti-SSRF. Qualquer outro valor, ou a variável ausente, mantém o bloqueio.
  Redes privadas, link-local e `localhost` por nome continuam bloqueados mesmo com a variável. A lista de
  domínios e a aprovação de navegação continuam valendo.
- **R2 · CLI falso.** `e2e/browser/fake-claude.ts` lê `--mcp-config`, chama `browser_open` com a URL de
  `FAKE_CLAUDE_URL`, repete enquanto a resposta for `approval_pending`, espera alguns segundos com a sessão
  aberta e encerra com uma mensagem final no formato `stream-json`.
- **R3 · roteiro.** `bun e2e/browser/verify.ts` sobe a pilha do E2E, uma página local, o runner com o CLI
  falso, liga o navegador do Yardie, pede uma tarefa no canal, aprova a navegação pela web e salva capturas
  em `docs/verificacao/gui-14/`.
- **R4 · registro.** O resultado, o que funcionou e o que falhou, fica no handoff e no PR.

## Critérios

- **A1** (runner, teste): sem a variável, ou com valor diferente de `1`, o loopback segue bloqueado; com
  `1`, o loopback passa e `10.0.0.1` segue bloqueado.
- **A2** (roteiro): o painel Tela mostra a imagem da página, a faixa de abas com o título da página e a barra
  de endereço com a URL.
- **A3** (roteiro): ao assumir o controle, a barra de endereço fica editável; a tela cheia mostra a mesma
  barra e as abas.
- **A4** (roteiro): as capturas de A2 e A3 ficam em `docs/verificacao/gui-14/`.

## Fora de escopo

- Página pública pela internet (depende da rede do ambiente).
- Desktop (só macOS).
- Resposta real de modelo.
