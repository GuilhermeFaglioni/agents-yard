# Passo 15 · 03 — Logo nova e anexos para os agentes

## Objetivo

1. O app usa a logo nova (o mascote de moletom com o crachá "AY") na lateral, no login, no topo do celular e nos
   ícones da aba e da PWA.
2. A pessoa envia **imagens e PDFs** junto da mensagem, e o agente os vê. Vídeo e áudio ficam fora.

Telas: `docs/design/README.md` e `docs/design/wireframes/01-canal.html` (compositor e mensagem com anexos).

## Decisões

- **Logo:** o arquivo do dono entra como está, só recortado e reduzido. O `icon.svg` antigo ("AY") sai: não existe
  versão vetorial da logo e ela não se redesenha.
- **Um envio só.** A mensagem e os arquivos vão na mesma requisição (`multipart/form-data` em
  `POST /channels/:id/messages`). Não há rascunho de arquivo no servidor nem faxina. O `clientId` segue evitando
  mensagem repetida em "Tentar de novo".
- **Guarda no Postgres** (`message_attachments`, `bytea`), como os anexos de skill. Entra na cópia diária do banco.
- **Tipos:** PNG, JPEG, WebP, GIF e PDF, conferidos pelo conteúdo, não pelo nome nem pelo tipo declarado.
  Arquivo cortado antes do fim é recusado como tipo inválido.
- **Limites:** 5 arquivos por mensagem, 15 MB somados, 10 MB por PDF, 3,75 MB e 2000 px de lado por imagem. O
  navegador reduz a imagem grande antes de enviar, então a pessoa não vê esse limite. Ele existe no servidor porque
  a API da Anthropic recusa imagem maior.
- **O que o agente recebe:**
  - Os anexos da **mensagem que o acionou** vão dentro do turno, como imagem ou documento, e ele os vê direto.
  - Os das **mensagens anteriores** no contexto, e os da mensagem de origem de uma tarefa, vão só como arquivo. O
    agente abre se precisar. Uma DM relê até 20 mensagens por turno; embutir tudo de novo multiplicaria o gasto.
  - Todos são gravados pelo runner em `anexos/`, na pasta do agente, e o prompt traz o caminho. Assim ele pode copiar,
    converter ou anexar o arquivo em outro lugar. Aparecem na tela Arquivos, onde o dono pode apagá-los.
- **Provedor compatível** (`anthropic_compatible`) e **PDF com senha** recebem só o arquivo: um modelo sem visão pode
  recusar o turno inteiro.
- **Teto do turno:** 15 MB. Entram primeiro os da mensagem atual, depois os mais novos. O que ficar de fora é citado
  como omitido.
- **Continuação do mesmo turno** (depois de aprovação ou pergunta, com a sessão retomada) não reenvia os arquivos;
  a nova tentativa de um turno que caiu antes de o agente responder reenvia.
- **Protocolo v13.** Um runner v12 recusaria ou ignoraria `turn.attachments`; o `hello` recusa a versão antiga. O
  limite de leitura do runner sobe de 16 para 32 MB.
- **Acesso:** baixa o anexo quem pode ler o canal. O service worker não guarda anexos.
- **Mensagem só com anexo** é válida, sem texto. Na notificação, na busca por palavra e nas rotinas o corpo é vazio; a
  prévia da notificação mostra os nomes.

## Fora de escopo

Vídeo, áudio, documentos do Office, agente enviando anexo na conversa, anexos no WhatsApp e em tarefas, apagar anexo
de mensagem enviada.

## Requisitos

- R1 (web): logo nova em `.ay-logo` nos três lugares, sem texto alternativo repetido (o nome já está ao lado).
- R2 (web): ícones 64, 180, 192, 512 e 512 maskable a partir da logo; manifesto e HTML sem `icon.svg`.
- R3 (banco): migração 0071 com `message_attachments`; `messages.body` pode ser vazio só para mensagem de pessoa.
- R4 (engine): `postMessage` aceita anexos, valida e grava na mesma transação; `MessageDTO.attachments` traz id, nome,
  tipo, tamanho e dimensões, nunca o conteúdo.
- R5 (servidor): envio por multipart com a mesma guarda de origem; JSON segue igual; download com `nosniff`, `private`
  e nome do arquivo; erros com código próprio.
- R6 (engine): o turno leva os anexos conforme as decisões acima.
- R7 (runner): grava em `anexos/` sem seguir link simbólico, monta os blocos nativos e informa os caminhos.
- R8 (web): botão, arrastar, colar, prévia, remover, redução da imagem, erros por arquivo, envio, falha e nova
  tentativa com os mesmos arquivos.
- R9 (web): imagem na conversa como miniatura que abre em modal; PDF como cartão que abre em outra aba.

## Critérios de aceite

- A1: lateral, login e topo do celular mostram `/logo.png`; o manifesto e o HTML apontam para PNGs que existem com o
  tamanho declarado, e `icon.svg` não é citado.
- A2: mensagem com uma imagem e um PDF volta com `attachments` na ordem enviada, sem conteúdo; mensagem só com anexo é
  aceita; sem texto e sem anexo é recusada.
- A3: tipo não aceito (conferido pelo conteúdo), imagem acima de 2000 px, arquivo grande demais, mais de 5 e
  soma acima de 15 MB são recusados com código próprio e nada é gravado.
- A4: repetir o mesmo `clientId` não duplica mensagem nem anexos.
- A5: quem não é do canal, outro canal, outra organização e id inexistente não baixam o arquivo.
- A6: o turno da mensagem com anexos os leva embutidos; no contexto seguinte vão só como arquivo; a continuação do
  mesmo turno não os reenvia; provedor compatível e PDF com senha vão sem embutir; o excedente aparece como omitido.
- A7: tarefa criada a partir de mensagem com anexo leva o arquivo.
- A8: o runner grava o arquivo, passa imagem e documento ao Claude Code e cita o caminho; nome malicioso e link
  simbólico em `anexos/` não escrevem fora da pasta.
- A9: o servidor aceita só runner v13.
- A10: no compositor dá para escolher, arrastar e colar; remover; enviar só com anexo; o erro aparece por arquivo.
- A11: falha no envio mantém os anexos e "Tentar de novo" os reenvia com o mesmo `clientId`.
- A12: a conversa mostra miniatura e cartão; o modal abre com teclado e fecha com Esc; textos em PT-BR e EN-US.
