# Agents Yard

Um time de agentes de IA trabalhando no seu computador: você conversa com eles em canais, distribui tarefas e aprova
o que for sensível. Os dados ficam na sua máquina.

## Instalar

**Com a sua IA.** Abra o Claude Code no terminal e cole:

```text
Instale o Agents Yard no meu computador seguindo as instruções de https://raw.githubusercontent.com/GuilhermeFaglioni/agents-yard-instalador/main/INSTALAR.md
```

**Sem IA.** Com os requisitos abaixo prontos, no terminal:

```bash
curl -fsSL https://github.com/GuilhermeFaglioni/agents-yard-instalador/releases/latest/download/instalar.sh -o instalar-agents-yard.sh
bash instalar-agents-yard.sh
```

No fim, abre uma página para você criar a sua conta.

## Do que precisa

- Mac (macOS 13 ou mais novo), Linux com systemd, ou Windows com [WSL](https://learn.microsoft.com/windows/wsl/install)
- Docker: [OrbStack](https://orbstack.dev), [Docker Desktop](https://www.docker.com/products/docker-desktop/) ou Docker do Linux
- [Claude Code](https://claude.com/claude-code) instalado e com login feito
- 5 GB livres no disco

## Usar no dia a dia

| Comando                                     | O que faz                                                                  |
| ------------------------------------------- | -------------------------------------------------------------------------- |
| `agents-yard abrir`                         | abre no navegador                                                          |
| `agents-yard status`                        | mostra o que está no ar                                                    |
| `agents-yard atualizar`                     | instala a versão nova, com cópia do banco e volta automática se der errado |
| `agents-yard parar` e `agents-yard iniciar` | desliga e liga                                                             |
| `agents-yard nova-senha`                    | gera um link para escolher outra senha                                     |
| `agents-yard desinstalar`                   | remove e mantém os seus dados                                              |

`agents-yard ajuda` mostra todos.

## Bom saber

- Tudo fica em `~/agents-yard` e em volumes do Docker. O Agents Yard só atende no seu próprio computador.
- As conversas com os agentes passam pelo provedor de IA que você usar, na sua conta.
- O WhatsApp já vem ligado: para usar, pareie o número na tela WhatsApp. Quem não quer pode desligar com
  `agents-yard whatsapp desligar`.
- Uso liberado, inclusive no trabalho. Revenda e redistribuição não são permitidas: veja a [licença](LICENCA.md).
