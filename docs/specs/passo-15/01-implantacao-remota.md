# Passo 15 · 01 — Rodar em casa e atualizar de longe

## Objetivo

O Agents Yard roda num notebook Windows (WSL2) em casa, publicado por um túnel da Cloudflare. O dono viaja e
publica versões novas só com `git push`, sem abrir o notebook.

## Decisões

- **O notebook puxa.** Ele não recebe webhook nem abre porta. A cada minuto lê o ramo `implantacao` com uma chave
  de deploy só de leitura.
- **O GitHub decide o que é publicável.** Quando o CI passa na `main`, o workflow `Publicar` grava o SHA no arquivo
  `producao` do ramo órfão `implantacao`. O ramo só tem esse arquivo: não carrega workflows (que o `GITHUB_TOKEN`
  não pode empurrar) e o histórico dele é o histórico de publicações. Publicar de novo o mesmo SHA vale como
  "tentar outra vez"; publicar um SHA antigo é a volta de versão.
- **A versão antiga fica no ar durante a construção.** Só depois o script espera os agentes, para o servidor, copia o
  banco, migra e sobe a nova. Falha em qualquer ponto depois disso volta versão e, se houve migração, banco.
- **Runner fora do container**, com usuário próprio (`yard`) sem acesso ao Docker nem a `/etc/agents-yard`.
- O isolamento por agente (GUI-15) fica desligado: exige runner como root e ainda não rodou com o Claude real.

## Requisitos

- R1. `GET /api/health` devolve `version` (de `APP_VERSION`) e `deploy` (arquivo de `DEPLOY_STATE_FILE`), sem expor
  texto livre: só commit, resultado, etapa e horário. Sem as variáveis, responde como antes.
- R2. O seed aceita `SEED_EMAIL` e `SEED_NAME`; sem eles usa os valores de desenvolvimento. Na implantação remota,
  só roda quando `SEED_PASSWORD` já existe em instalações preparadas antes do primeiro acesso; instalações novas usam
  o cadastro no navegador.
- R3. O manifesto do PWA é pedido com credenciais, para funcionar atrás do Cloudflare Access.
- R4. Falha na publicação deixa a versão anterior no ar, com os dados de antes.
- R5. Queda de energia no meio da publicação: ao ligar, a publicação recomeça usando a cópia já feita.
- R6. Erro passageiro (rede, registro de imagens) tenta de novo até 3 vezes e não derruba o que está no ar.

## Critérios de aceite

- A1. Saúde com e sem as variáveis; arquivo ausente, inválido ou com campos extras não quebra nem vaza. (R1)
- A2. Seed com e-mail e nome próprios. (R2)
- A3. `index.html` gerado tem o manifesto com `crossorigin="use-credentials"`. (R3)
- A4. Numa máquina Linux com systemd: instalação, atualização, versão que não sobe, migração que falha e
  interrupção no meio. (R4 a R6)
