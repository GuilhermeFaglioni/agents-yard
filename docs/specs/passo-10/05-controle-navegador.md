# Passo 10 · Fatia 05: controle do navegador (fps, endereço e abas)

Origem: teste real em 2026-12-04. Durante o "Assumir controle", a tela ficou lenta, com 2 fps, e o painel não mostrava o endereço nem as abas. Esta fatia é um adendo a `00-contratos.md` e continua no protocolo v11, com mensagens novas e opcionais.

## Requisitos

- **R1 · fps por modo:** o runner limita os frames da sessão em `screen.watch` a 1 frame a cada 500 ms quando ninguém controla a sessão. Quando uma pessoa controla a sessão (`screen.control` take aceito), o limite passa a 1 frame a cada 100 ms, ou seja, até 10 fps. O limite volta a 500 ms no release, no fim da sessão ou quando o controlador sai. Vale para `browser`. No `desktop`, também vale "até 10 fps", limitado pelo custo da captura.
- **R2 · `screen.tabs` (runner → servidor):** `{type:"screen.tabs", runId, sessionKind:"browser", tabs:[{id, url, title, active}]}`.
  - Limites: no máximo 20 abas, `id` opaco de até 64 caracteres, `url` de até 2048 caracteres e `title` de até 200 caracteres. Uma URL com mais de 2048 caracteres é truncada.
  - Na `url`: só `http` e `https`, sem userinfo; outro esquema vira `about:blank`.
  - Quando enviar: só com a sessão em watch, ao começar o watch, e quando uma aba muda (navegação concluída, abrir, fechar, trocar de aba ou mudar o título). Mudanças seguidas geram uma mensagem a cada 250 ms no máximo.
- **R3 · relay:** o servidor repassa `screen.tabs` aos espectadores da execução, com a mesma autorização dos frames. A mensagem não é gravada em banco, evento nem log. O último `screen.tabs` fica em memória e é enviado a quem se inscrever depois.
- **R4 · navegação humana:** `screen.input` ganha `kind:"nav"`, com `navAction` (`goto`, `back`, `forward`, `reload`, `tab_new`, `tab_activate`, `tab_close`), `url` (para `goto` e `tab_new`) e `tabId` (para `tab_activate` e `tab_close`).
  - Só vale para quem controla a sessão (o controlador atual) e só em `sessionKind` `browser`. O servidor descarta o resto, como já faz com os outros inputs.
  - Servidor e runner vinculam cada controle a uma geração; cada navegação também leva um `requestId`. O runner descarta entradas enfileiradas de gerações antigas, e o relay descarta resultados de uma geração ou requisição anterior. A web continua recebendo o formato atual de `screen.nav.result`.
  - O conteúdo não entra em log, evento nem banco.
  - Risco aceito: a URL navegada fica no histórico do perfil do agente, como qualquer navegação; o servidor não registra.
- **R5 · allowlist:** `goto` e `tab_new` com `url` passam pela mesma checagem de domínio do agente, com allowlist, IDN e sufixo público. O proxy anti-SSRF continua valendo.
  - Os erros possíveis são `domain_not_allowed`, `invalid_url`, `tab_not_found`, `last_tab` e `tab_limit`.
  - O runner responde `screen.nav.result {type, runId, ok, code?}`, e o servidor repassa a resposta só ao controlador.
  - `tab_new` sem `url` abre `about:blank`. Fechar a última aba é recusado com `last_tab`.
- **R6 · conteúdo não confiável:** `title` e `url` vêm da web. A UI os mostra só como texto, nunca como HTML nem como link clicável fora do painel.
- **R7 · UI:** numa sessão `browser`, o painel Tela mostra uma faixa de abas e uma barra de endereço acima da imagem, tanto no modo embutido quanto em tela cheia.
  - Só quem controla pode editar e clicar. Os outros espectadores só leem.
  - Os controles são voltar, avançar, recarregar, campo de endereço (Enter faz `goto`), abas clicáveis com × para fechar e + para nova aba.
  - Um `screen.nav.result` com `ok:false` mostra a mensagem traduzida junto à barra.
  - O teclado digitado na barra não vai para a página como `screen.input`.
- **R8 · wireframe:** o wireframe 11 é atualizado antes da UI, com o estado de controle em tela cheia, a barra de endereço e as abas.

## Critérios (ligados a testes)

- **A1** (runner): com take ativo, dois frames saem a menos de 500 ms um do outro; sem take, ou depois do release, o intervalo mínimo volta a 500 ms.
- **A2** (runner): `screen.tabs` respeita os limites, remove o userinfo, troca esquemas inválidos e não é enviado sem watch.
- **A3** (servidor): o relay repassa `screen.tabs` aos espectadores autorizados e entrega o último ao novo inscrito.
- **A4** (servidor): `nav` vindo de quem não controla é descartado; `screen.nav.result` vai só ao controlador.
- **A5** (runner): `goto` para domínio fora da allowlist retorna `domain_not_allowed` e não navega; `back`, `forward`, `reload` e as ações de aba funcionam; fechar a última aba retorna `last_tab`.
- **A6** (web): a barra e as abas aparecem; ficam desabilitadas para quem não controla; Enter envia `nav goto`; o erro aparece traduzido; títulos são mostrados como texto.

## Mensagens para a web

No WebSocket realtime, o servidor envia ao inscrito autorizado `screen.tabs` com a lista completa e
`screen.nav.result` somente ao controlador atual:

```ts
{ type: 'screen.tabs'; runId: string; sessionKind: 'browser'; tabs: Array<{
  id: string; url: string; title: string; active: boolean;
}> }
{ type: 'screen.nav.result'; runId: string; ok: boolean; code?:
  'domain_not_allowed' | 'invalid_url' | 'tab_not_found' | 'last_tab' | 'tab_limit' }
```

Para navegar, a web envia `{type:'screen.input', runId, sessionId, input}`. `input` é
`{kind:'nav', navAction:'goto', url}`; ações `back`, `forward` e `reload` levam somente `navAction`;
`tab_new` leva `url` opcional; `tab_activate` e `tab_close` levam `tabId`. O servidor acrescenta
`sessionKind:'browser'` e encaminha o input ao runner somente para o controlador. A URL e o título
de `screen.tabs` são conteúdo não confiável e devem ser renderizados como texto.
