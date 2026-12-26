# Workflows · 03 · Editor em canvas no desktop (GUI-60)

## Objetivo

No desktop, o workflow aparece e se edita como caixas e setas, no estilo do n8n. No celular continua a lista
da GUI-51. Os dois editores mexem na mesma definição: editar em um reflete no outro. Durante e depois de uma
execução, cada nó do canvas mostra o estado do seu passo mais recente.

## Fora de escopo

Nós avançados (Para cada, Paralelo/juntar, Subworkflow) e workflow de erro (GUI-52); realtime por WebSocket
(o canvas usa o mesmo recarregamento por intervalo da linha do tempo enquanto a execução roda); desfazer/refazer.

## Decisões

- **React Flow** (`@xyflow/react` 12, MIT) desenha o canvas. Ele já traz nós focáveis, setas do teclado para
  mover o nó selecionado e Delete/Backspace para apagar, com rótulos ARIA.
- **Estado único do editor = grafo** (`apps/web/src/workflows/graph.ts`): gatilho, limites, `start`, nós, arestas
  e posições. A lista é derivada do grafo (`definitionToList`); quando o grafo não cabe na lista (junção ou nó com
  duas saídas), a lista abre só para leitura com aviso e o canvas continua editável.
- **Posições na definição**: campo opcional `layout` (`{ [nodeId]: { x, y } }`) em `WorkflowDefinition`.
  O motor ignora. A validação aceita só números finitos e ids de nós existentes. Nós sem posição recebem uma
  arrumação automática em camadas a partir do início.
- **Ligações**: a saída de uma Condição tem duas alças, Sim (`true`) e Não (`false`), uma aresta por alça. Os
  outros nós têm uma alça de saída e podem abrir mais de uma seta (o motor já roda todas). Recusadas: laço no
  próprio nó, aresta repetida e qualquer ligação que feche ciclo. Um nó com duas entradas roda uma vez por seta
  que chega; o "juntar e esperar todos" é da GUI-52.
- **Início**: o primeiro nó criado é o início; apagar o início passa o papel para um nó sem entrada; o painel do
  nó tem "Definir como início".
- **Desktop ≥ 900 px** abre no canvas com alternância Canvas/Lista; abaixo disso só a lista.

## Contratos

- `WorkflowDefinition.layout?: Record<string, { x: number; y: number }>` (protocolo; erro de validação
  `invalid layout for <id>`).
- Sem rota nova: publicar continua `PUT/POST` da GUI-49 com a definição (agora com `layout`).

## Requisitos

- R1 O grafo adiciona, liga, desliga, move e apaga nós (Agente, Esperar, Condição) e converte para uma
  definição válida; uma definição que a lista representa volta igual pela lista.
- R2 Editar na lista preserva as posições dos nós que continuam e posiciona os novos.
- R3 Ligações inválidas (laço, repetida, ciclo, Condição sem ramo) são recusadas; apagar um nó apaga suas arestas.
- R4 As posições são gravadas e validadas na definição.
- R5 Cada nó mostra o estado do passo mais recente da execução escolhida: rodando, ok, erro, esperando, pulado.
- R6 Clicar num nó abre o painel com a configuração e o último resultado (saída ou erro).
- R7 Teclado e leitor de tela no básico: cada nó tem rótulo com tipo, título e estado; selecionar, mover com as
  setas e apagar com Delete.
- R8 Desktop abre no canvas e alterna com a lista; celular mostra só a lista.

## Critérios de aceite

- A1 (R1) Montar no grafo o workflow de exemplo (Agente → Condição; sim: Agente; não: Esperar) gera definição
  válida e a mesma lista que o editor em lista monta.
- A2 (R2) Adicionar um passo pela lista mantém as posições dos nós antigos e dá posição ao novo.
- A3 (R3) Laço, aresta repetida, ciclo e Condição sem ramo são recusados; apagar o início apaga suas arestas e
  passa o início adiante.
- A4 (R4) `layout` válido passa; coordenada não numérica ou id desconhecido é recusado.
- A5 (R5) O estado do nó vem do passo de maior `seq` daquele nó.
- A6 (R1, R8) A tela no desktop monta no canvas o workflow de exemplo, publica a definição com `layout` e a lista
  mostra os mesmos passos.
- A7 (R5, R6) Com execução aberta, o nó mostra o estado; clicar nele mostra a configuração e o último resultado.
- A8 (R7) Os nós têm rótulo acessível; Delete no nó selecionado o apaga.
- A9 (R8) Em 375 px não há alternância e aparece a lista.
