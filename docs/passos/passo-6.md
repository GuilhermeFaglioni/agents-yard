# Passo 6 — Comunicação: DM e `send_message`

**Meta:** agentes se comunicam de forma autônoma: postar em canal (com ou sem @menção que aciona) e
conversar por **mensagem direta (DM)** com pessoas e outros agentes, inclusive de dentro de uma tarefa.

**Origem:** teste do passo 5 — tarefa "mande uma mensagem no chat" falhou: execução de tarefa não posta
no canal e não existe ferramenta para isso.

## Decisões (dono do produto, 2026-11-18)

- DM entra já, e a @menção em canal continua como opção.
- DM = canal `kind:'dm'` com exatamente 2 participantes (pessoa↔agente, pessoa↔pessoa, agente↔agente);
  única por par; privada aos dois.
- Em DM com agente, toda mensagem da pessoa aciona o agente (sem precisar de @).
- Ferramenta `send_message` disponível em execuções de conversa e de tarefa (nunca na verificação).
- Resposta da pessoa a uma DM enviada por tarefa acorda o agente numa execução de conversa normal
  (não reabre a tarefa); o prompt traz a mensagem anterior do agente como contexto.

## Fatias

0. **Contratos + wireframe** (orquestrador + Sonnet): `docs/specs/passo-6/00-contratos.md`,
   `docs/design/wireframes/06-dm.html`.
1. **01 back DM** (Luna): dados, rotas, roteamento, eventos, privacidade.
2. **02 send_message** (Luna): ferramenta, limites, anti-loop, passo `message_sent`, prompt. Depois do 01.
3. **03 web DM** (Sonnet): lateral "Mensagens diretas", abrir DM, tela, selo "via tarefa". Depois do 01;
   em paralelo ao 02.
4. Revisão (Gemini) + teste real.

## Pronto quando

- Tarefa "avise o #geral que o deploy saiu" → mensagem do agente no #geral com selo "via tarefa".
- Tarefa "pergunte ao Guilherme por DM se pode publicar" → DM aparece na lateral com badge; respondo e o
  agente responde na DM.
- Tarefa "peça ao @revisor para revisar o arquivo X" → post no canal de origem com menção e o revisor roda.
- Abro DM com o Yardie pela lateral e conversamos sem @.
- Telas batem com `06-dm.html`; testes sem rede verdes.
