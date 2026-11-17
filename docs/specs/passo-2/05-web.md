# Fatia 05 — Web: passos, aprovação e pergunta no chat

**Dono:** frontend (Claude Sonnet 5.5). **Depende de:** contratos §7–§8 (pode começar contra fakes).
**Branch:** `passo-2-05-web`.

## Referências
`design/design-system.md` (§8.1 estados do avatar, §8.2 regras: aprovação sempre como cartão,
impedimento sempre com saídas), `design/explorations/22-chat-desktop.html` (passos de execução e cartão de
aprovação), `23-chat-mobile-pwa.html` (aprovação no celular). Spec do passo 1 `05-web-chat.md` R6 (a
execução é a própria mensagem do agente em formação).

## Requisitos
- **R1** Passos ao vivo: sob o corpo da linha do agente (a mesma linha da execução), uma lista compacta dos
  passos (`StepDTO.summary`, ícone por ferramenta, ✓/✗ pelo resultado), recolhível; aberta enquanto a
  execução roda, recolhida ("N passos") quando termina. Vem de `run.step` ao vivo e de `steps` no GET.
- **R2** Cartão de aprovação (`approval.updated`, `approvals` no GET) dentro da linha do agente da execução:
  título, detalhe (comando/caminho em mono), botões **Aprovar** e **Negar** para quem pode decidir (dono da
  org ou quem iniciou — o cliente mostra os botões e trata 403 com mensagem); depois de decidido, o cartão
  mostra o resultado e quem decidiu; expirado mostra "expirou".
- **R3** Cartão de pergunta: a pergunta, botões para as opções (se houver) e campo de resposta livre;
  enviar responde; respondida mostra a resposta e quem respondeu.
- **R4** Avatar: `waiting` enquanto a execução está `waiting_approval`/`waiting_input` (R7 do passo 1
  ganha esse mapeamento), com rótulo acessível traduzido.
- **R5** No celular, os botões do cartão ficam ao alcance do polegar e com alvo ≥ 44 px (design system).
- **R6** Erros 409 (já decidida/respondida) atualizam o cartão sem erro feio; textos em pt-BR e en-US.

## Critérios de aceite (automatizados, lógica pura)
- **A1** Redutor: `run.step` em sequência acumula passos por execução sem duplicar (`runId`+`seq`); GET
  mescla com os ao vivo.
- **A2** Redutor: `approval.updated` pending → cartão pendente na execução; approved → decidido; um evento
  antigo não volta o status (monotônico: pending < decidido/expirado).
- **A3** Redutor: `question.updated` idem.
- **A4** Mapa de estado: `waiting_approval`/`waiting_input` → avatar `waiting`.
- **A5** Linhas (`buildRows`): passos e cartões ficam na linha da execução; a linha continua única.

## Verificação do orquestrador (manual)
- **M1** Telas comparadas com 22 e 23 (desktop e 390 px).

## Verificação
`bun run typecheck`, `bun run lint`, `bun run test`, `bun run build`.
