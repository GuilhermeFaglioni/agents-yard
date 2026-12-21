# Passo 12 · 23: inferência no orquestrador (fatia 3b das conversas entre agentes)

## Objetivo

Ligar a camada de inferência (spec 22) ao orquestrador de conversas (spec 20/21): depois de cada fala, a
camada opina sobre quem fala em seguida e se o objetivo foi atingido. As regras continuam sendo a rede de
segurança: sem camada, ou com resposta em fallback, o comportamento é o de antes (rodízio).

## Fora de escopo

- Persistir provider/chave por organização na UI (variáveis de ambiente).
- UI que mostra o provider da decisão (fatia 4).
- Segunda checagem de confiança: o limiar é só o da camada.

## Decisões

- `EngineDeps.inference?: InferenceLayer`. O servidor monta com `inferenceLayerFromEnv(process.env)`.
- `inferConversationDecision(db, layer, { runId, replyBody })` só lê (sem locks) e devolve
  `ConversationInference | null`. Erros são engolidos (`console.warn`) e viram `null`.
- A chamada é I/O de rede: acontece **antes** da transação que grava a fala, nunca com locks seguros.
  `stay_silent` só é conhecido dentro da transação; nesse caso a inferência já feita é descartada
  (custo raro e aceito).
- Precedência em `completeConversationTurn` com mensagem: teto de rodadas; controle `end` (`agreed`);
  controle `next`; @menção única; inferência `objective_met` (valor ≥ 0.5, sem fallback) → `done` com
  `ended_reason = 'objective_met'`; inferência `next_speaker` (sem fallback, participante válido ≠ quem
  falou) → motivo `inference`; rodízio.
- `decision` do turno: `{ provider: inference?.provider ?? 'rules', next, reason, confidence? }`.

## Requisitos

- **R1** `EngineDeps.inference` opcional; `index.ts` exporta `./inference`.
- **R2** `inferConversationDecision` monta `state` (tema, objetivo, resumo, últimas 8 falas, nova fala) e
  as perguntas `next_speaker` (choice, handles exceto o atual; omitida se só há uma opção) e
  `objective_met` (binary, só com objetivo). Retorna `null` se não é turno de conversa, a conversa não está
  `active` ou não há camada.
- **R3** `executeRun` chama R2 antes da transação de fechamento quando `reason = 'conversation'` e há texto.
- **R4** Precedência acima em `completeConversationTurn(input.inference?)`.
- **R5** `.env.example` documenta as variáveis `INFERENCE_*`, `TYPESAFE_API_KEY`.

## Critérios de aceite

- **A1** Sem controle nem menção, a inferência escolhe o próximo (`reason: 'inference'`, provider gravado).
- **A2** Menção vence inferência; controle vence inferência.
- **A3** Confiança baixa (fallback) ou provider que lança → rodízio.
- **A4** `objective_met` alto → `done` / `objective_met`.
- **A5** Sem camada → comportamento anterior.
- **A6** `executeRun` ponta a ponta: a inferência roda fora da transação (o provider consegue travar a
  linha da conversa com `for update nowait`) e o turno grava provider e próximo.
