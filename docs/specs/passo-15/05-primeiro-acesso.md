# Passo 15 · 05 — Primeiro acesso, troca e recuperação de senha

## Objetivo

Quem instala o Agents Yard cria a própria conta na tela, com nome, e-mail e senha. Nenhuma senha é gerada nem fica
em arquivo de configuração. Depois, a pessoa troca a senha em Configurações e, se esquecer, gera um link novo no
computador onde o Agents Yard roda.

Telas: `docs/design/wireframes/13-primeiro-acesso.html`.

## Decisões

- **O link é a permissão.** Uma instalação sem conta aceita o cadastro de quem tiver o código de instalação
  (`SETUP_CODE`), que o instalador gera e abre como `/setup#code=…`. Sem isso, num servidor publicado na internet, o
  primeiro visitante viraria dono. O código vai depois do `#`, então não chega a log de servidor nem de túnel, e a
  tela o tira da barra de endereço.
- **`SETUP_CODE` ausente desliga o cadastro** (falha fechado). Instalações atuais e o ambiente de desenvolvimento não
  mudam. Com alguém já cadastrado, o código deixa de valer.
- **Pendente = nenhum `member` no banco.** Se o servidor cair entre criar o usuário e criar o espaço, o cadastro
  continua pendente e pode ser refeito com o mesmo código, inclusive com o mesmo e-mail.
- **O cadastro público do Better Auth continua desligado.**
- **O seed continua só para desenvolvimento e testes.** A criação do espaço (organização, canal, máquina e Yardie) é
  uma função única usada pelos dois.
- **Recuperação sem e-mail.** Não há servidor de e-mail: `conta-cli link-senha <e-mail>` imprime um link que vale 1
  hora e serve uma vez. Usa o mecanismo de redefinição do Better Auth; o pedido por HTTP segue desligado.
- **Senha:** de 8 a 128 caracteres, sem regra de composição. Um campo com "mostrar senha", sem repetir a senha.

## Fora de escopo

Convidar outras pessoas, verificação por e-mail, login social, segundo fator, trocar o e-mail.

## Requisitos

- R1 (servidor): `GET /api/setup`, público e sem cache, responde só `{ "pending": boolean }`. `pending` é verdadeiro
  quando há `SETUP_CODE` e nenhum membro.
- R2 (servidor): `POST /api/setup` com `{ code, name, email, password, timezone? }` cria a pessoa, o espaço com ela
  como dona, a máquina com o hash do `RUNNER_TOKEN` e o Yardie, e responde `201 { "ok": true }` já com o cookie da
  sessão. Exige `Origin` confiável. Pedidos simultâneos criam um dono só.
- R3 (servidor): erros `{ error: { code, message } }`: `403 forbidden` (origem), `403 invalid_code`,
  `409 already_done` (também com `SETUP_CODE` ausente), `422 invalid` (campos), `503 runner_token_missing`. O código é
  comparado em tempo constante e nem ele nem a senha aparecem em log ou em resposta.
- R4 (servidor): `conta-cli.ts link-senha <e-mail>` imprime `<BETTER_AUTH_URL>/reset-password#code=…`; e-mail
  desconhecido sai com código 1. `conta-cli.ts link-cadastro` imprime `<BETTER_AUTH_URL>/setup#code=…` enquanto o
  cadastro está pendente; depois disso sai com código 1. Redefinir a senha encerra todas as sessões da pessoa.
- R5 (web): `/setup` com nome, e-mail e senha; fuso do navegador. Lê o código do `#`, limpa a barra de endereço e o
  guarda só em memória. Sem código, mostra o campo "Código de instalação". Sucesso entra no app.
- R6 (web): com cadastro pendente, `/login` e as rotas do app sem sessão levam a `/setup`; sem cadastro pendente,
  `/setup` leva a `/login`. Falha ao consultar `GET /api/setup` cai no login, como hoje.
- R7 (web): `/reset-password` com senha nova; sucesso leva ao login com aviso; link vencido ou usado explica como
  gerar outro. O login ganha "Esqueci a senha", que explica o comando.
- R8 (web): Configurações → Conta ganha "Trocar senha" (senha atual e nova) e encerra as outras sessões.
- R9 (implantação): `deploy/instalar.sh` deixa de perguntar e-mail e nome e de gerar `SEED_PASSWORD`; grava
  `SETUP_CODE` e termina mostrando o link de cadastro. `aplicar.sh` só roda o seed quando há `SEED_PASSWORD` (máquinas
  preparadas antes desta mudança) e, na primeira versão, não exige o runner conectado enquanto não há conta.
- R10: PT-BR e EN-US em todos os textos; tela e estados acessíveis pelo teclado e com erro anunciado.

## Critérios de aceite

- A1. Sem `SETUP_CODE`, `pending` é falso e o cadastro responde `already_done`, mesmo com banco vazio. (R1, R3)
- A2. Código errado, vazio ou de outro tamanho não cria nada. (R3)
- A3. Cadastro válido cria um dono, um espaço no fuso enviado, canal, máquina e Yardie; a resposta traz sessão válida
  e o login com a mesma senha funciona. (R2)
- A4. Dois cadastros simultâneos com e-mails diferentes: um `201`, um `409`, um único dono. (R2)
- A5. Usuário criado sem espaço (queda no meio): `pending` continua verdadeiro e o mesmo e-mail termina o cadastro com
  a senha nova. (R2)
- A6. Origem não confiável é recusada; senha com 7 ou 129 caracteres, e-mail inválido e nome em branco dão `invalid`. (R3)
- A7. `POST /api/auth/sign-up/email` e `POST /api/auth/request-password-reset` seguem recusados. (R1, R4)
- A8. Link de senha funciona uma vez, vence em 1 hora e encerra as sessões; e-mail desconhecido sai com 1. (R4)
- A9. Tela de cadastro: código do `#` some da barra; sem código aparece o campo; erros do servidor viram texto próprio;
  sucesso entra no app. (R5)
- A10. Redirecionamentos de R6, inclusive com a consulta falhando. (R6)
- A11. Redefinir e "Esqueci a senha". (R7)
- A12. Trocar senha: senha atual errada, sucesso e campos limpos ao terminar. (R8)
- A13. `instalar.sh` não contém `SEED_PASSWORD`; `aplicar.sh` só chama o seed com a variável presente. (R9)

## Pontos de teste

`createApp` com `createTestDb` (rotas); funções exportadas do `conta-cli`; telas com o roteador e API falsos;
`bash -n` e teste de texto dos scripts de implantação.
