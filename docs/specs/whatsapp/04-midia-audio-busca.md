# WhatsApp · fatia 4 · mídia, áudio transcrito e busca (GUI-56)

Imagens, documentos e áudios entram de verdade, e as conversas viram memória que o dono e os agentes
conseguem buscar. Continua valendo tudo das fatias 1 a 3: número pessoal, conversa privada fora de
tudo que vai ao modelo, agente só nas conversas liberadas e envio de agente com a política de aprovação.

## Regras

- **R1 · Webhook.** O normalizador lê de `imageMessage`, `videoMessage`, `audioMessage` e
  `documentMessage` só o MIME, o nome, o tamanho e se é nota de voz (`ptt`). A URL cifrada e a chave
  da mídia nunca são guardadas. Figurinha fica como `[sticker]`, sem download.
- **R2 · Arquivos.** Mensagem nova (ao vivo, recebida ou enviada pelo celular) com arquivo nasce com
  `media_status = pending`. O ciclo do servidor (a cada 3 s) baixa pelo provedor
  (`downloadMedia`) e grava no disco local, numa pasta por org (`WHATSAPP_MEDIA_DIR`; no compose, o
  volume `whatsapp_media`). Acima de 16 MiB vira `too_large`; três falhas seguidas viram `failed`.
  Histórico importado guarda só o tipo e o nome (não baixa o passado). O arquivo só abre para o dono
  em `GET /api/orgs/:orgId/whatsapp/messages/:id/media`, com `nosniff`, CSP `sandbox` e, fora de
  imagem/áudio/vídeo, como download.
- **R3 · Transcrição local.** Áudio novo nasce com `transcript_status = pending`. Depois do download,
  o ciclo transcreve com whisper.cpp na própria máquina (`ffmpeg` converte para WAV 16 kHz, `whisper-cli`
  escreve o texto). Nada vai para serviço externo. Sem `WHISPER_MODEL`, o status vira `unavailable` e a
  tela mostra só o player. O texto do áudio passa pelo classificador da fatia 3 (fora de conversa
  privada) e pode gerar o push de "precisa de você".
- **R4 · Agente.** O histórico que o agente recebe e `whatsapp_read_conversation` mostram
  `(áudio transcrito) <texto>` no lugar de `[audio]`. A tarefa de resposta de uma conversa de agente
  espera a transcrição do áudio novo por até 2 minutos antes de nascer.
- **R5 · Envio.** A tela envia um arquivo por vez (JSON com base64, até 16 MiB; SVG e HTML recusados),
  com o texto como legenda. O envio entra na mesma fila (`kind = media`), conta nos mesmos limites e sai
  por `sendMedia`. O agente tem `whatsapp_send_media`, que reenvia um arquivo já guardado (pelo id da
  mensagem que o traz) para uma conversa liberada, com a mesma política e aprovação do texto. Arquivo
  de conversa privada nunca é reenviado. Anexar arquivo do espaço de trabalho do agente fica para depois.
- **R6 · Busca.** Texto e transcrição de cada mensagem entram no índice semântico existente
  (`semantic_chunks`, tipo `whatsapp_message`, sem canal), que a busca do `recall` não enxerga.
  `GET /api/orgs/:orgId/whatsapp/search?q=` junta a busca por significado (conversas não privadas) com
  a busca por palavra no banco (todas, inclusive privadas, porque não sai do servidor). O agente tem
  `whatsapp_search`, limitado às conversas liberadas, ou a todas as não privadas quando o dono pediu.
- **R7 · Privacidade.** Marcar a conversa como privada apaga na hora os trechos dela do índice; a
  sincronização nunca indexa conversa privada.

## Provedor

`downloadMedia` usa `POST /v1/chat/getBase64FromMediaMessage/:instance` e `sendMedia` usa
`POST /v1/message/sendMedia/:instance`, no formato da Evolution API v2 (o whatsmiau diz seguir a mesma
API). A documentação do whatsmiau não confirma esses dois caminhos: conferir com a instância real antes
de usar o número, como já vale para `sendText` e `markMessageAsRead`.

## Critérios de aceite

- **A1** O webhook com áudio traz tipo, tamanho e nota de voz, sem a URL cifrada.
- **A2** O ciclo baixa, guarda fora do banco, recusa arquivo grande, desiste depois de 3 falhas, não
  baixa histórico; o disco local recusa chave fora da pasta; o arquivo só abre para o dono.
- **A3** A transcrição aparece com o texto; sem transcritor, o áudio fica sem texto.
- **A4** A resposta do agente espera a transcrição e lê o que foi dito.
- **A5** Imagem enviada pela tela sai pelo provedor com legenda e vira mensagem nossa; tipo perigoso e
  arquivo faltando são recusados.
- **A6** Buscar por assunto acha a mensagem certa, inclusive o que foi dito em áudio, na tela e pelo
  agente.
- **A7** Conversa privada sai do índice e só a busca por palavra da tela do dono a encontra.
- **A8** `agentOnly` fica nas conversas liberadas para agentes.
- **A9** Reenviar arquivo pelo agente segue a aprovação; arquivo de conversa privada não sai.

Testes: `packages/engine/src/whatsapp/media.test.ts`, `gateway-tools.test.ts` (fim),
`apps/server/src/whatsapp/routes.test.ts` (fim), `config.test.ts` (fim) e
`apps/web/src/whatsapp/whatsapp.page.test.tsx` (fim).
