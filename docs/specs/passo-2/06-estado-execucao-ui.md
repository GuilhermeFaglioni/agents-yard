# Fatia 06 — Estado das execuções no chat (correção a partir do teste visual)

**Origem:** teste visual do passo 2 (navegador integrado, 2026-11-17). **Dono:** web (Claude Sonnet 5.5) +
servidor (GPT-6 Luna) nos itens marcados. **Branch:** `passo-2-06-estado-ui`.

## Problemas observados (DOM real)

1. **Ordem:** a resposta final aparece **acima** do bloco de passos que a produziu; só se reorganiza quando
   chega outra mensagem. Passos se repetem após uma aprovação (2, 3, 4 entradas iguais).
2. **"Executando" perpétuo:** depois da resposta surge uma linha extra vazia do agente com o mesmo horário e
   avatar `running`, por mais de 25–47 s; só some ao enviar outra mensagem ou recarregar. O servidor publica
   `run.updated` (done) depois de `message.created` — logo o defeito está no cliente (redutor/linhas/fila de
   eventos) ou na entrega; a causa precisa ser encontrada e coberta por teste.
3. **Sucesso falso:** o ponto de status do avatar fica verde em toda resposta, inclusive de comando que falhou
   e de execução esperando aprovação; o estado `done` só aparece quando outra mensagem chega; passo com
   `class="bad"` mostra o ícone de sucesso.
4. **Recarga:** passos de execuções concluídas somem (o GET só traz passos de execuções ativas); o cartão de
   aprovação vira texto colado na resposta.
5. **Textos internos:** o cartão mostra "Decisão ask para Bash. Peça aprovação…" (texto de política) e os
   passos mostram o caminho absoluto da máquina (`/Users/.../agents/yardie-…/teste-ui.txt`).

## Modelo de estado (regra única)

- **Uma execução = um bloco do agente** na conversa, logo abaixo da mensagem-gatilho, na ordem:
  **passos → cartões (aprovação/pergunta) → texto**. Mensagens do agente da mesma execução (intermediária ao
  pausar e final) ficam **dentro** do bloco, depois dos passos daquele trecho; nunca acima dos passos.
- **O status vem do servidor**; o cliente nunca infere "terminou" por ausência de evento. Cada `RunDTO` traz
  `updatedAt` (ISO, do servidor) e o cliente aplica só o mais novo (empate: ordem de rank atual).
- **Estado visual do avatar** (efêmero, não é status): `running`/`typing` enquanto ativo; `waiting` em
  `waiting_*`; `done` por 3 s **só** quando a execução termina `done` e o último passo não falhou (senão
  `blocked` por 3 s se falhou, depois `idle`); `idle` no resto. O ponto de status verde só aparece nesses 3 s.
- Passo com falha mostra ícone de falha.

## Requisitos

- **R1 (contrato)** `RunDTO` ganha `updatedAt: string` (servidor: coluna existente ou `finished_at`/
  `heartbeat_at`/`started_at`/`created_at`, o mais recente). `StepDTO.summary` usa caminho **relativo à pasta
  do agente** (ou só o nome do arquivo) em vez do absoluto. O `detail` da aprovação é o comando/caminho exato
  (mono), nunca o texto da política; o título continua legível. _(servidor — Luna)_
- **R2** `GET …/messages` devolve `steps` de **todas** as execuções cujas mensagens-gatilho estão na página
  (inclusive `done`/`failed`/`canceled`), máx. 50 por execução. _(servidor — Luna)_
- **R3** Causa do "executando" perpétuo encontrada (registrar no relatório o porquê) e corrigida; teste que
  falha antes reproduzindo a sequência real de eventos (inclusive ordem `message.created` → `run.updated`,
  `run.updated` antes de `message.created`, e eventos de passos/delta intercalados). _(web — Sonnet)_
- **R4** Linhas: bloco único por execução com a ordem do modelo acima; passos sem duplicata (chave
  `runId+seq`, e `toolUseId` para casar chamada/resultado); nenhuma linha vazia do agente quando há mensagem
  final. _(web)_
- **R5** Avatar/ponto de status conforme o modelo; `done` aplicado na hora do `run.updated(done)` e expirando
  sozinho em 3 s; falha → `blocked`. Ícone de passo com falha. _(web)_
- **R6** Recarga reproduz o mesmo bloco (passos, cartões decididos, texto) que havia ao vivo. _(web + R2)_

## Critérios de aceite

- **A1** Sequência real (running → steps → delta → message.created → run.updated done): uma linha do agente,
  passos acima do texto, avatar `done` imediato e `idle` após 3 s (timers falsos). Idem com `run.updated`
  chegando antes de `message.created`.
- **A2** Execução com pausa (aprovação) e retomada: passos do 1º trecho → texto intermediário → cartão
  decidido → passos do 2º trecho → texto final; sem passos repetidos.
- **A3** Execução `done` cujo último passo falhou → avatar `blocked` (não `done`), ponto não verde.
- **A4** `waiting_approval` → avatar `waiting`, ponto não verde.
- **A5** `run.updated` antigo (updatedAt menor) depois de um novo não regride o status.
- **A6** Recarga (loaded com steps/approvals de execução done) produz as mesmas linhas que o ao vivo.
- **A7** (servidor) GET traz passos de execuções done; summary com caminho relativo; detail da aprovação é o
  comando exato; RunDTO.updatedAt presente e crescente a cada transição.

## Verificação do orquestrador (manual)

- **M1** Repetir o teste visual (mesmos cenários) e confirmar os 5 problemas resolvidos.
