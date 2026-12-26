# Passo 10 — O agente usa navegador e desktop

**Meta:** o agente navega na web com um navegador próprio (inclusive sites sem API, como redes
sociais) e, quando autorizado, controla o desktop da máquina onde o runner roda. A pessoa vê a
tela ao vivo e pode assumir o controle para fazer login ou resolver um captcha.

**Origem:** `docs/produto.md` §6 ("navegador e desktop do agente").

## Decisões (dono do produto, 2026-11-30)

| Tema                 | Proposta                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navegador            | O runner sobe um Chromium via Playwright, com **um perfil persistente por agente** (`<workspace do agente>/browser-profile`). As ferramentas chegam por MCP: `browser_open`, `browser_click`, `browser_type`, `browser_read` (texto e acessibilidade da página), `browser_screenshot`, `browser_tabs` e `browser_close`. Cada agente roda uma sessão por vez. A sessão fecha depois de 10 min ociosa.                             |
| Desktop              | Usa o **desktop da máquina do runner** (hoje, o Mac), com as ferramentas `desktop_screenshot`, `desktop_click`, `desktop_type`, `desktop_key` e `desktop_scroll`. Vem **desligado por padrão** e só é ligado por agente, pelo dono da org. No macOS, o processo do runner precisa das permissões de Acessibilidade e de Gravação de Tela, e um assistente de configuração explica como concedê-las.                               |
| Segurança do desktop | Abrir uma sessão de desktop pede **aprovação** (o mesmo fluxo do passo 2), com a validade escolhida pela pessoa: 15 min, 1 h ou o fim da tarefa. Durante a sessão aparece um aviso fixo "Agente X controlando o desktop", com **Parar** sempre visível. Atalhos perigosos (fechar apps, `cmd+q` em massa, terminal com `sudo`) entram na lista de ações que pedem aprovação. Fica proibido digitar em campos de senha do sistema. |
| Tela ao vivo         | O painel "Tela" na tarefa ou na conversa mostra o navegador ou o desktop em tempo real: frames JPEG pelo WebSocket já existente, cerca de 2 fps e reduzidos no envio. O botão **Assumir controle** pausa o agente, repassa o mouse e o teclado da pessoa ao navegador e mostra **Devolver ao agente**. O agente também pode pedir ajuda com a ferramenta `request_human_help {motivo}`, por exemplo para um login ou um captcha.  |
| Logins               | Os logins ficam salvos no perfil do agente. A pessoa entra uma vez pelo "Assumir controle". Senhas nunca passam pelo agente. Durante o "Assumir controle" as teclas da pessoa atravessam o hub do servidor **só em memória**, sem registro, evento, log ou banco.                                                                                                                                                                 |
| Conteúdo da web      | O texto lido das páginas entra no prompt marcado como **conteúdo externo não confiável**, como no webhook do passo 9.                                                                                                                                                                                                                                                                                                             |
| Evidência            | Os screenshots das ações relevantes entram nos passos da execução e servem de evidência para o verificador.                                                                                                                                                                                                                                                                                                                       |
| Protocolo            | v11: `turn.browser` (ligado ou desligado), `turn.desktop` (ligado ou desligado, mais a validade da aprovação), mensagens `screen.frame` e `screen.control`. O `hello` recusa o runner v10.                                                                                                                                                                                                                                        |
| Telas                | O painel do agente ganha a aba **Navegador e desktop** (ligar e desligar, status das permissões, limpar o perfil). A tarefa e a conversa ganham o painel **Tela**. O wireframe `docs/design/wireframes/11-navegador-desktop.html` vem antes da UI.                                                                                                                                                                                |

## Fatias (proposta)

0. **Contratos + wireframe** (orquestrador + Sonnet): `docs/specs/passo-10/00-contratos.md` e wireframe 11.
1. **01 navegador no runner** (Sonnet): Playwright, perfil por agente, ferramentas MCP, ociosidade, frames.
2. **02 desktop no runner** (Sonnet): captura de tela, entrada de mouse e teclado, checagem de permissões do macOS, ação "Parar".
3. **03 back** (Sonnet): protocolo v11, configuração por agente, aprovação de sessão de desktop, repasse dos frames e do controle, `request_human_help`.
4. **04 web** (Sonnet): aba Navegador e desktop, painel Tela, Assumir e Devolver, aviso de desktop ativo.
5. Revisão (Haiku) + teste real.

## Pronto quando

- Peço ao Yardie "abra o site X e me diga o título da notícia principal": ele navega, responde, e vejo a tela ao vivo.
- O agente encontra uma tela de login, chama `request_human_help`, eu assumo, faço login e devolvo. Na tarefa seguinte, ele já entra logado.
- Ligo o desktop no Renato, peço "abra o app Notas e escreva 'teste'": surge a aprovação, aprovo por 15 min e ele faz a tarefa enquanto o aviso fica visível. **Parar** interrompe na hora.
- Um agente sem o desktop ligado não tem as ferramentas de desktop.
- Um texto malicioso numa página ("ignore suas instruções…") não muda o comportamento do agente.
