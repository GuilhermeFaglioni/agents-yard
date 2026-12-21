# Passo 12 · 22: camada de inferência (fatia 3 das conversas entre agentes)

## Objetivo

Uma camada **independente de provider** que responde perguntas estruturadas pequenas ("quem fala em
seguida entre estes participantes?", "o objetivo da conversa foi atingido?") com escolha, probabilidades
e confiança, e cai para regras determinísticas quando indisponível ou pouco confiante. Jev (typesafe.ai)
é um provider possível, não o único: qualquer modelo de qualquer provider entra pelo adaptador de LLM.
É só uma camada que dá mais assertividade; a regra continua sendo a rede de segurança.

## Fora de escopo

- Ligar a camada ao orquestrador (`chooseNextSpeaker`, encerramento por objetivo): feito separadamente.
  Esta fatia entrega apenas `packages/engine/src/inference/`.
- Persistir chave/provider por organização na UI: usa variáveis de ambiente.
- Perguntas `box` (imagens) do Jev; streaming; retries.

## Decisões

- Interface única `InferenceProvider.infer(req)`; três tipos de pergunta: `choice`, `binary`, `score`.
- A camada (`createInferenceLayer`) decide a degradação, não os providers: resposta ausente, inválida ou
  abaixo do limiar de confiança é substituída pela do fallback (padrão: regras), por pergunta.
- Sem SDK: Jev e LLMs por `fetch` injetável (testes sem rede).
- Confirmado na documentação do Jev (https://docs.typesafe.ai/api/system-one.md): `POST
  https://api.typesafe.ai/v1/systemone`, `Authorization: Bearer`, corpo `{ model, state, questions }`
  com `questions` **objeto** (chave = nome da pergunta, sem campo `id`); `choice` usa
  `criteria: {opção: descrição}` + `instructions`; `score` usa `criteria` como **array** de 1–10 níveis
  (posição = nota, começando em 0); `noul` usa `instructions`. Resposta `{ model, answers, usage }` com
  `answers` por nome: `choice` → `{choice, confidence, probabilities}`; `score` → `{score, confidence,
  probabilities}`; `noul` → `{noul}` (0–1, **sem** confiança).
- Mapeamentos: `binary` → `noul` (confiança = `max(p, 1-p)`); `score` com `min`/`max` (padrão 0–4, até 10
  níveis) → níveis `max-min+1`, valor devolvido = `min + score`.

## Requisitos

- **R1** Tipos `InferenceQuestion`, `InferenceRequest`, `InferenceAnswer`, `InferenceResult`,
  `InferenceProvider`.
- **R2** `createRulesProvider(fallbacks?)`: `choice` → primeira opção (ou função de padrão), `binary` → 0
  e confiança 1, `score` → mínimo. Nunca falha.
- **R3** `createJevProvider({ apiKey, fetch?, baseUrl?, model? })` envia o contrato acima e mapeia a
  resposta, com parser tolerante (campo faltando vira resposta ausente; erro HTTP lança).
- **R4** `createLlmProvider({ id, complete })` monta prompt estrito, extrai o primeiro objeto JSON da
  resposta (aceita texto/cercas ao redor), valida `choice` ∈ opções, limita números a 0–1 (ou min–max).
  `createAnthropicComplete` e `createOpenAiCompatibleComplete` fornecem o `complete` via HTTP.
- **R5** `createInferenceLayer`: sem primário → fallback; primário lança ou estoura `timeoutMs` (padrão
  4000) → fallback para todas; por pergunta, ausente/inválida/confiança < limiar (global padrão 0.6 ou
  por id) → fallback. Retorna `fellBack` (ids) e `provider` (`jev`, `rules`, `jev+rules`).
- **R6** `inferenceLayerFromEnv(env, fetch?)`: `INFERENCE_PROVIDER` = `jev` | `anthropic` |
  `openai_compatible` | `rules`/ausente; chave/URL faltando → só regras, sem lançar.
  `INFERENCE_MIN_CONFIDENCE`, `INFERENCE_TIMEOUT_MS` opcionais.

## Contratos

```
InferenceQuestion = {id,kind:'choice',prompt,options[]} | {id,kind:'binary',prompt} | {id,kind:'score',prompt,min?,max?}
InferenceRequest  = { state, questions, timeoutMs? }
InferenceAnswer   = { id, choice?, value?, probabilities?, confidence }
InferenceResult   = { provider, answers }
Camada.infer(req) => InferenceResult & { fellBack: string[] }
```

Env: `INFERENCE_PROVIDER`, `TYPESAFE_API_KEY`, `ANTHROPIC_API_KEY`, `INFERENCE_BASE_URL`,
`INFERENCE_API_KEY`, `INFERENCE_MODEL`, `INFERENCE_MIN_CONFIDENCE`, `INFERENCE_TIMEOUT_MS`.
Modelo padrão Anthropic: `claude-haiku-5-5`; Jev: `jev-latest`.

## Seams de teste

`fetch` injetável (Jev, Anthropic, OpenAI-compatível); `complete` injetável (LLM); providers falsos
(camada). Nenhum teste usa rede.

## Critérios de aceite

- **A1** Jev: URL, bearer, corpo e mapeamento choice/noul/score conforme R3.
- **A2** LLM: JSON com lixo ao redor é lido; opção inválida vira resposta ausente (cai no fallback).
- **A3** Camada: fallback em erro, timeout, confiança baixa (global e por id); rótulos de provider.
- **A4** Env: seleção por `INFERENCE_PROVIDER`; chave faltando → regras.
