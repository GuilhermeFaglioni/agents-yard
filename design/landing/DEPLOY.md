# Publicar a landing

O Coolify serve a branch `landing` com Nginx, sem build, em https://agentsyard.faglionidev.com. A branch não contém o
código da plataforma: só `design/landing/site/` e a pasta `instalar/` com os pacotes.

```bash
bun design/landing/build.ts                              # gera site/
bash instalador/empacotar.sh AAAA.M.D                    # num Mac; gera os pacotes
bash instalador/publicar-landing.sh AAAA.M.D             # prepara em instalador/saida/landing, sem enviar
bash instalador/publicar-landing.sh AAAA.M.D --enviar    # publica; o Coolify atualiza em cerca de um minuto
```

Para mudar só a landing, rode a primeira linha e a última com a versão que já está em `instalador/saida/VERSAO`.

Configuração no Coolify: repositório `agents-yard`, branch `landing`, build pack `Static`, Base Directory `/`, porta 80.
