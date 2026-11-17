# Agents Yard — Design system (base)

> **Status:** base aprovada para iniciar o desenvolvimento (17 nov 2026). O documento é vivo: ajustes entram conforme a implementação avança.
> Direção escolhida: **Argila · Cristal Sans** (vidro com luz, sobre base neutra, acento terracota).
> Tokens em `packages/ui/src/styles/tokens.css` (fonte da verdade; `design/tokens.css` virou só um apontamento). Telas de referência em `design/explorations/`
> (a decidida é `11-argila-cristal-sans.html`; o avatar dos agentes é `21-avatar-builder-vetorial.html`). Ver também `docs/produto.md` e `docs/arquitetura.md`.

## 1. Princípios

1. **Calmo para o uso diário.** Base neutra de baixa saturação. O acento aparece só onde há ação ou estado: item ativo, menção, botão principal, estado "executando".
2. **Profundidade com propósito.** Vidro e brilho servem para separar camadas e chamar atenção ao que pede ação (aprovação, execução). Não são decoração.
3. **Pessoa e agente se distinguem de relance.** Pessoas: avatar circular. Agentes: pessoa desenhada em vetor num quadrado arredondado, com anel de estado.
4. **Esperar é estado, não texto.** Cartões de aprovação, pergunta e "Continuar" têm tratamento próprio, diferente de mensagem.
5. **Funciona no celular e sem movimento.** Layout fluido, alvos de toque confortáveis, `prefers-reduced-motion` respeitado.
6. **Original.** Sem marcas reconhecíveis; as referências foram usadas só como estudo de padrões.

## 2. Cores

Tokens com prefixo `--ay-`, mapeados para as variáveis do shadcn (`--background`, `--primary`, ...) e para o Tailwind v4 (`@theme inline`). Tema escuro é o principal; o claro vive em `[data-theme="light"]`.

| Papel                   | Escuro                            | Claro                          | Uso                                   |
| ----------------------- | --------------------------------- | ------------------------------ | ------------------------------------- |
| `bg`                    | `#141312`                         | `#f7f6f3`                      | fundo do app                          |
| `bg-side`               | `#181716`                         | `#efede8`                      | barras laterais                       |
| `surface` / `-2` / `-3` | `#1e1d1b` / `#262523` / `#2f2d2a` | `#fff` / `#f1efea` / `#e6e3dc` | cartões, campos, hover                |
| `fg`                    | `#e9ebec`                         | `#1a1d1f`                      | texto                                 |
| `fg-muted`              | `#9ba2a6`                         | `#596064`                      | texto secundário                      |
| `fg-subtle`             | `#7d858a`                         | `#737a7e`                      | metadados, placeholders               |
| `accent`                | `#d38b6c`                         | `#b05a36`                      | ação principal, item ativo            |
| `accent-text`           | `#e3a186`                         | `#9a4c2b`                      | menções, links, texto no acento suave |
| `ok`                    | `#6cc08b`                         | `#2f8a4f`                      | feito, sucesso                        |
| `warn`                  | `#e0b04f`                         | `#a06a0a`                      | aguardando aprovação                  |
| `danger`                | `#e5726b`                         | `#c8453f`                      | falha, impedimento, negar             |
| `info`                  | `#6ba7d9`                         | `#2d6fa8`                      | executando                            |

**Regras**

- Acento nunca é a cor de um estado de status. Status usa `ok / warn / danger / info`.
- Um único botão primário por cartão/visão.
- Matiz dos avatares varia por entidade (`--h`), com saturação 28% e luz 40% fixas para manter a calma.
- Cores de times (pontos na sidebar) usam matizes distintos, saturação média.

## 3. Tipografia

- **Onest** para tudo (texto e títulos). **Geist Mono** para código, IDs de tarefa, tempos e comandos.
- Sem serifa (decisão: o sans em tudo deu mais coerência com o vidro).
- Escala: 11.5 (rótulos em caixa alta com tracking) · 12.5 (metadados) · **14.5 (corpo da mensagem)** · 16 · 20 (título de canal) · 28 (títulos de página).
- Pesos: 400 corpo, 500–600 ênfase e botões, 700 só avatar e contadores.
- Entrelinha 1.5. Números de tempo e orçamento em mono com `font-variant-numeric: tabular-nums`.

## 4. Espaçamento, raios e densidade

- Base de **4 px** (`--ay-space-1..8`). Densidade **média**: mensagem com 12px de respiro vertical e 20px nas laterais.
- Raios: `sm 10` (campos, itens de lista) · `md 14` (botões, cartões pequenos) · `lg 20` (cartões de ação, compositor) · balão de mensagem `6 20 20 20` · pílulas `999` · avatar de agente `38%`.
- Larguras: sidebar 264, painel direito 320, cartões de ação com máx. 560.

## 5. Profundidade

| Camada           | Receita                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------- |
| Fundo do app     | cor `bg` + manchas de luz (radiais com acento, info e warn em 10–24%)                                   |
| Painéis de vidro | `--ay-glass` + `backdrop-filter: var(--ay-blur)` + borda `--ay-glass-line` + sombra `--ay-shadow-glass` |
| Cartões de ação  | vidro + **borda de gradiente 1px** (pseudo-elemento com máscara, `--ay-gradient-border`)                |
| Aprovação        | mesma receita, com borda em gradiente âmbar (`warn`)                                                    |
| Compositor       | vidro flutuante com `--ay-shadow-float`; no foco a borda vira acento→info                               |
| Brilho           | `--ay-glow` no botão primário e no badge "executando" (só esses dois)                                   |

**Atenção ao desempenho:** `backdrop-filter` é caro no celular. Usar vidro apenas em sidebar, painel, compositor e cartões; no mobile e em `prefers-reduced-transparency`, cair para superfície opaca (`--ay-surface`) sem blur.

## 6. Movimento

- Entrada de mensagem: fade-up de 8px, 400ms, `--ay-ease`, com atraso de ~50ms entre itens (máx. 6).
- Hover/pressão: 100–150ms. Cartão de tarefa sobe 2px no hover.
- Estado "executando": ponto pulsante e spinner de 1s. Passos concluídos fixam o ícone de check.
- Tudo desliga em `prefers-reduced-motion`. Nunca esconder conteúdo atrás de animação.

## 7. Ícones

Traço de 1,7px, cantos arredondados, 16px (12–14px em contextos pequenos). Conjunto previsto: **Lucide** (padrão do shadcn). Os ícones atuais nas telas são provisórios no mesmo estilo.

## 8. Componentes base

Todos estão em `design/explorations/11-argila-cristal-sans.html` (tela do chat e vitrine no fim da página).

| Componente                    | Notas                                                                                                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Avatar**                    | Pessoa: círculo (foto ou inicial). Agente: pessoa em vetor montada no construtor, com anel e ponto de estado. Tamanhos 24 / 48 / 96 / 192. Ver seção 8.1. |
| **Mensagem**                  | Avatar + nome + horário + etiquetas (`Chefe`, `Agente · cérebro`, `bot`) + balão. Menção em `accent-soft`. Indicador de thread.                           |
| **Chip de tarefa**            | ID mono + título + badge de status. Aparece sob a mensagem que a criou.                                                                                   |
| **Badge de status**           | `Na fila` (neutro), `Executando` (info, pulsa), `Aprovação` (warn), `Feito` (ok), `Impedido/Falhou` (danger). Sempre texto + ponto; nunca só cor.         |
| **Cartão de execução**        | Cabeçalho (status, título, tempo, Pausar) → lista de passos com linha vertical, tempo por passo e diff → barra de orçamento → rodapé (máquina e pasta).   |
| **Cartão de aprovação**       | Título, explicação em uma frase, bloco mono com o comando exato, ações **Aprovar** (primário) / Ver diff / Negar, e "esperando há X".                     |
| **Cartão de sistema**         | Linha tracejada para eventos (ex.: limite de empurrões) com ação **Continuar**.                                                                           |
| **Botões**                    | Primário (acento, brilho), secundário (vidro), ghost, perigo (texto vermelho). Tamanhos normal e `sm`. Foco visível com anel do acento.                   |
| **Campos**                    | Fundo `bg`, borda `line-strong`, foco em acento.                                                                                                          |
| **Compositor**                | Vidro flutuante: texto, barra de ferramentas (negrito, código, @, anexo), dica de quem responde, botão Enviar.                                            |
| **Abas**                      | Controle segmentado em pílula (Mensagens, Tarefas, Execuções, Fixados).                                                                                   |
| **Item de navegação**         | Ativo com degradê do acento e barra lateral. Contadores em pílula do acento; ponto colorido por time.                                                     |
| **Cartão de tarefa (painel)** | Título, ID, avatar do responsável, badge. Agrupado por estado.                                                                                            |

## 8.1 Avatar do agente (decidido)

Agentes são **pessoas desenhadas em vetor**, montadas por quem configura o agente (construtor de avatar). Pessoas reais continuam com foto ou círculo com inicial; os agentes se distinguem pelo quadrado arredondado com ilustração humana e pelo anel de estado.
Referência viva (desenho, opções, animações e interface do construtor): `design/explorations/21-avatar-builder-vetorial.html`. O exemplo estático é `20-avatar-vetorial.html`; o construtor em pixel art (`19`) foi descartado como direção visual.

**Formato**

- SVG com `viewBox` 120 × 120, busto (cabeça e ombros), sobre um quadrado arredondado (raio 24%, `--ay-avatar-radius`) com fundo que depende do estado. Escala livre.
- Tamanhos de referência: **24** (listas, presença), **36–40** (compacto), **48** (mensagens), **96–104** (cartões, ficha do agente), **192** (construtor).
- Por fora, o **anel de estado** e o **ponto de estado** no canto, os mesmos do restante do app.
- Abaixo de 36 px, o ponto de estado perde o ícone e vira só um ponto colorido. A 24 px a identidade vem de cabelo, pele e cor do fundo; não depender de detalhes finos (óculos, crachá) para distinguir agentes.

**Configuração (um JSON pequeno por agente, guardado no cadastro do agente)**

| Campo     | Valores                                                                                     |
| --------- | ------------------------------------------------------------------------------------------- |
| `skin`    | 0–5 (seis tons)                                                                             |
| `hair`    | `curto`, `longo`, `coque`, `cacheado`, `raspado`, `topete`, `careca`                        |
| `hairC`   | 0–9 (preto, castanho, castanho claro, loiro, grisalho, ruivo, azul, roxo, rosa, verde-água) |
| `eyes`    | `pontos`, `grandes`, `cilios`                                                               |
| `facial`  | `nenhum`, `bigode`, `barba`                                                                 |
| `glasses` | `nenhum`, `quadrado`, `redondo`, `escuros`                                                  |
| `head`    | `nenhum`, `bone`, `gorro`, `fone`, `laco`                                                   |
| `outfit`  | `camiseta`, `moletom`, `blazer`, `gola`, `colete`                                           |
| `outC`    | 0–7 (terracota, sálvia, azul, lavanda, areia, rosa, grafite, creme)                         |
| `bg`      | 0–7 (matiz do fundo nos estados ocioso e digitando)                                         |
| `badge`   | 0 ou 1 (crachá do Yard)                                                                     |

**Estados: expressão, figurino e props** (o servidor só informa o estado; o front decide o resto)

| Estado          | Rosto                                           | Figurino e props                                                                         | Fundo                   | Animação (suave)                          |
| --------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------- | ----------------------------------------- |
| Ocioso          | sorriso leve                                    | figurino base                                                                            | cor do agente           | cabeça respira, pisca                     |
| Executando      | boca reta, olha de lado                         | **põe o fone** (se não tiver chapéu ou fone), notebook, mãos digitando, linhas de código | azul                    | olhar de lado, digitação, código piscando |
| Aguardando você | olhos arregalados, sobrancelhas altas, boca "o" | **placa de "!"** erguida                                                                 | âmbar                   | placa balança                             |
| Digitando       | boca abre e fecha                               | fone no ouvido, balão com reticências                                                    | cor do agente           | reticências em sequência                  |
| Concluído       | olhos em arco, sorrisão                         | **medalha** no peito, joinha, confete                                                    | verde                   | joinha quica, confete cai                 |
| Impedido        | sobrancelha preocupada, boca para baixo         | **curativo**, gota de suor                                                               | vermelho                | cabeça treme, gota cai                    |
| Pausado         | olhos fechados                                  | **pijama** listrado, **gorro de dormir**, zzz                                            | azul-noite com estrelas | respira devagar, zzz sobe                 |

**Regras**

- A troca de figurino por estado é uma propriedade do produto, ligada por padrão e desligável na configuração (modo "só expressão").
- Cores de estado (fundo, anel) usam sempre os tokens semânticos; o fundo dos estados ocioso e digitando é a cor de identidade do agente.
- Animação em ease suave, curta e em laço; no máximo um movimento principal por estado.
- Com `prefers-reduced-motion` as animações param; figurino, props e anel continuam mostrando o estado.
- Camadas do rosto, de baixo para cima: cabelo de trás, corpo e roupa, cabeça, rosto (olhos, sobrancelhas, pelos, boca), cabelo da frente, óculos, itens de cabeça, props do estado.
- **Itens de cabeça que cobrem** (`bone`, `gorro`, gorro de dormir): escondem o cabelo da coroa (curto, topete, coque, raspado, cacheado); só ficam visíveis o cabelo longo atrás e as mechas dos lados. Eles terminam acima das sobrancelhas. `fone` e `laco` ficam por cima do cabelo.
- **Barba** segue o contorno do queixo, com a linha de cima acima da boca (boca em tom mais claro). **Bigode** fica entre o nariz e a boca, e a boca desce cerca de 2,5 unidades para não se confundir com ele.
- O avatar nunca é uma imagem enviada: é sempre desenhado a partir da configuração (sem upload, sem hospedagem), o que permite escalar e mudar o tema sem regenerar nada.

## 8.2 Telas desenhadas (revisão)

Índice com todas: `design/explorations/00-indice-telas.html`.

| Tela                  | Arquivo                      | Decisões nela                                                                                                                                                                          |
| --------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chat desktop          | `22-chat-desktop.html`       | Mensagem de agente **sem balão** (pessoas com balão); execução com Pausar e Parar; aprovação com "aprovar e não perguntar neste ramo"; seletor de aprovação no compositor              |
| Chat no celular (PWA) | `23-chat-mobile-pwa.html`    | Superfícies **opacas**, sem vidro nem blur; cartão "Aguardando você" no topo; aprovação como tela própria (destino da notificação); barra de abas com Conversas, Tarefas, Agentes e Eu |
| Ficha do agente       | `24-ficha-do-agente.html`    | Página longa com navegação lateral por seção; construtor de avatar embutido; cérebro, computador, ferramentas com aprovação por ferramenta, visibilidade, orçamento, memória e regras  |
| Quadro de tarefas     | `25-tarefas-quadro.html`     | Quadro por estado com alternância para lista; critério de aceite visível no cartão; gaveta de detalhe fechável com histórico e pendências                                              |
| Canal e time          | `26-canal-e-time.html`       | Ordem de quem responde (chefe do canal, chefe do time, bot); matriz de quem pode chamar quem; teto anti-loop; gatilhos e rotinas                                                       |
| Estados do sistema    | `27-estados-do-sistema.html` | Primeiro acesso com a Yardie; vazio, offline, runner fora do ar, orçamento atingido, impedimento escalado, fila da máquina, esqueletos e toasts                                        |

**Regras que essas telas fixam**

- Ação que muda algo fora do app (push, gasto) sempre aparece como **cartão de aprovação** com o comando exato, nunca como texto solto.
- Todo impedimento tem saídas claras ("Enviar", "Pedir a alguém", "Reatribuir"); nunca silêncio.
- No celular, a ação principal fica na parte de baixo, ao alcance do polegar, com botões de pelo menos 44 px de altura.
- Texto de aviso sempre diz o que aconteceu e o que fazer em seguida.

## 9. Estados e acessibilidade

- Foco visível sempre (anel de 2px do acento). Alvos de toque ≥ 40px no mobile.
- Status nunca depende só de cor (texto e ponto).
- Contraste mínimo 4.5:1 para texto. O acento do tema claro foi escurecido para `#b05a36` (texto branco no botão primário ≈ 4,8:1) e o `fg-subtle` foi ajustado nos dois temas.
- Mensagens de agente: avaliar "sem balão" (texto direto no fundo) como variante, mantendo o balão para pessoas.

## 10. Pendências e próximos passos

- Telas ainda não desenhadas: ficha do agente no celular, configurações do workspace e de conta (usuários, convites, conectores, runners), busca, rotinas e webhooks (tela própria), execuções (histórico), visão de uso e orçamento do workspace, tela de login e convite.
- Mensagens de agente sem balão e modo de aprovação no compositor (levantados na pesquisa) ainda não aplicados.
- **Avatar:** mais penteados, formatos de cabeça e de ombros; figurino por estado configurável por agente; revisar o tema claro (fundos de estado); testar legibilidade a 24 px; ligar o construtor à ficha do agente (salvar o JSON no cadastro).
- Bot do workspace (Yardie) e agentes não humanos: o construtor atual só gera pessoas. Decidir se haverá criaturas ou robôs.
- Decisões descartadas nas explorações (rostos abstratos de `17` e `18`, estilos de pivô `12`–`16`, pixel art `19`) ficam em `design/explorations/` só como histórico.
- Medir o contraste de todos os pares de cor com ferramenta (os valores atuais foram calculados à mão) e testar a versão sem vidro em aparelhos reais.
- Decisões da revisão (aprovadas em 17 nov 2026): mensagem de agente **sem balão** (pessoas com balão); ficha do agente em **página longa** com navegação lateral; critério de aceite visível no cartão da tarefa; superfícies opacas no celular.
- Escolher conjunto final de ícones (Lucide) e self-host das fontes.
- Traduzir para componentes React/shadcn em `packages/ui` quando a base for aprovada.
