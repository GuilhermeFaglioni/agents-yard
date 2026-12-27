import type { Kit } from '../build';
import { FRASE } from './config';
import { cssTelas, cursor, telas } from './telas';

/* Landing: a página se monta, recebe um pedido e o termina; as seções seguintes contam a história. Nada depende do scroll. */
export default (k: Kit) => {
  const { t, av, live, tag, check, p } = k;
  const { T, make } = telas(k);
  const post = (cls = '') => `<div class="post ${cls}"><div class="ph"></div><p class="ttl">${t('Revisão<br>completa', 'Full<br>tune-up')}</p><p class="selo">${t('R$&nbsp;120', '$45')}</p><p class="rod"><b>Ana Bikes</b>${t('Sábado, 9h às 13h', 'Saturday, 9 to 1')}</p></div>`;
  const ic = (d: string) => `<i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg></i>`;
  const alca = '<span class="alca" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
  const pausa = `<button class="pausa" type="button" aria-pressed="false"><span class="p0">${t('Pausar', 'Pause')}</span><span class="p1">${t('Continuar', 'Resume')}</span></button>`;
  const COR: Record<string, string> = { leo: '#8f2f8b', bia: '#1f57d3', nina: '#0b6f80', yardie: '#00693a', rui: '#8a4300', iris: '#a3235c', teo: '#43409c' };
  const nomes: Record<string, string> = { leo: 'Léo', bia: 'Bia', nina: 'Nina', yardie: 'Yardie', rui: 'Rui', iris: 'Íris', teo: 'Téo' };
  const cenas = [
    { chip: ['Divulgar a revisão', 'Promote the tune-up'], x: [T.legenda, T.arte, T.precos], q: ['Enviar as respostas?', 'Send the replies?'], r: ['Vai para 4 clientes no WhatsApp. O post fica pronto para você publicar.', 'Goes to 4 customers on WhatsApp. The post is ready for you to publish.'], ok: ['4 clientes respondidos e post pronto.', '4 customers answered and the post is ready.'] },
    { chip: ['Organizar a semana', 'Organise the week'], x: [T.agenda, T.contas, T.confirma], q: ['Confirmar os horários com os clientes?', 'Confirm the bookings with customers?'], r: ['Envia um aviso no WhatsApp para cada horário marcado.', 'Sends a WhatsApp reminder for each booking.'], ok: ['Agenda fechada e clientes avisados.', 'Schedule set and customers notified.'] },
    { chip: ['Cotar pneus', 'Get tyre quotes'], x: [T.estoque, T.pesquisa, T.compra], q: ['Enviar o pedido ao Fornecedor B?', 'Send the order to Supplier B?'], r: ['Vai pelo WhatsApp. É o menor preço, e o pagamento continua com você.', 'Goes over WhatsApp. It is the lowest price, and payment stays with you.'], ok: ['Pedido enviado ao Fornecedor B.', 'Order sent to Supplier B.'] },
  ];
  const sobra: [string, string, string][] = [
    ['leo', 'Corrigir o texto que ela escreveu', 'Fix the text it wrote'], ['bia', 'Montar a arte com a sua foto', 'Build the artwork with your photo'], ['nina', 'Responder quem perguntou o preço', 'Reply to everyone who asked the price'],
    ['rui', 'Conferir quem já pagou', 'Check who has paid'], ['iris', 'Encaixar os horários da semana', 'Fit in the week’s bookings'], ['yardie', 'Lembrar de tudo isso amanhã', 'Remember all of it tomorrow'],
  ];
  const riscos = [
    { who: 'bia', tipo: 'ok', n: ['Risco baixo', 'Low risk'], h: ['Salvar a arte na pasta do mês', 'Save the artwork to this month’s folder'], m: ['É rotina e dá para desfazer.', 'It is routine and can be undone.'], s: ['Feito sem chamar você.', 'Done without calling you.'], d: ['', ''] },
    { who: 'nina', tipo: 'warn', n: ['Risco médio', 'Medium risk'], h: ['Responder 4 clientes no WhatsApp', 'Reply to 4 customers on WhatsApp'], m: ['Fala com clientes em nome da loja.', 'It speaks to customers on the shop’s behalf.'], s: ['Enviado. Os 4 clientes foram respondidos.', 'Sent. All 4 customers got a reply.'], d: ['Nada foi enviado. A Nina guardou os rascunhos.', 'Nothing was sent. Nina kept the drafts.'] },
    { who: 'teo', tipo: 'bad', n: ['Risco alto', 'High risk'], h: ['Rodar um comando fora da pasta dele', 'Run a command outside its folder'], m: ['Pode mudar arquivos do seu computador.', 'It could change files on your computer.'], s: ['Feito. O resultado está na tarefa.', 'Done. The result is in the task.'], d: ['Nada foi mudado. O agente segue sem isso.', 'Nothing was changed. The agent carries on without it.'] },
  ];
  const equipe: [string, string, string, string, string, string, string][] = [
    ['nina', 'Responder clientes', 'Answering customers', 'Atendimento', 'Support', 'Responde no WhatsApp e chama você quando precisa.', 'Replies on WhatsApp and calls you when needed.'],
    ['leo', 'Escrever posts', 'Writing posts', 'Conteúdo', 'Content', 'Transforma o que você conta em legenda e roteiro.', 'Turns what you tell it into captions and scripts.'],
    ['bia', 'Criar artes', 'Making artwork', 'Arte', 'Design', 'Monta a peça com as suas fotos, no formato certo.', 'Builds the piece with your photos, in the right format.'],
    ['rui', 'Conferir pagamentos', 'Checking payments', 'Financeiro', 'Finance', 'Confere a sua planilha e avisa o que falta receber.', 'Checks your spreadsheet and flags what is due.'],
    ['iris', 'Cuidar da agenda', 'Running the calendar', 'Agenda', 'Scheduling', 'Encaixa horários no Google Agenda e prepara os lembretes.', 'Fits bookings into Google Calendar and prepares reminders.'],
    ['teo', 'Pesquisar compras', 'Researching purchases', 'Compras', 'Purchasing', 'Compara fornecedores e deixa o pedido escrito.', 'Compares suppliers and drafts the order.'],
  ];
  const ctl = `<button class="ctl" type="button"><span class="k0">${t('Assumir o controle', 'Take control')}</span><span class="k1">${t('Devolver ao agente', 'Hand back')}</span></button>`;
  return {
    title: 'Agents Yard · Agentes que terminam o trabalho',
    body: `${p.nav('ink')}
<main>
<section class="heroi um"><div class="tinta" aria-hidden="true"></div>
  <svg class="fios" aria-hidden="true">${[0, 1, 2].map((i) => `<path class="f f${i}"/><path class="f p f${i}"/>`).join('')}</svg>
  <div class="copy"><h1 class="tit pc"><span class="gh">${t('Agentes que terminam o trabalho.', 'Agents that finish the job.')}</span><span class="vi" aria-hidden="true"><span></span><mark></mark><i></i></span>${alca}</h1>
    <div class="led pc">${t('Você pede uma vez. Uma equipe de IA divide, faz cada parte e chama você para decidir. Está em <b>alpha</b>: já dá para usar, mas ainda tem falhas.', 'You ask once. An AI team splits it, does each part and calls you to decide. It is in <b>alpha</b>: usable today, still rough.', 'p', 'class="lead"')}${alca}</div></div>
  <div class="pede pc"><div class="campo"><p class="txt"><span></span><i></i></p><span class="env" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V5M5.500 11.500 12 5l6.500 6.500"/></svg></span></div>
    <div class="chips" role="group" aria-label="Escolha um pedido">${t('Veja um exemplo:', 'See an example:', 'span')}${cenas.map((s, i) => `<button type="button" data-i="${i}">${t(s.chip[0]!, s.chip[1]!)}</button>`).join('')}</div>${alca}</div>
  <div class="slots" aria-hidden="true">${[0, 1, 2].map((j) => `<div class="slot pc s${j}">${cenas.map((s, i) => make(s.x[j]!, `c${i}`)).join('')}${alca}</div>`).join('')}</div>
  <div class="volta pc" aria-live="polite">${cenas.map((s, i) => `<div class="anda c${i}">${s.x.map((x) => `<span class="q">${av(x.who)}${check}</span>`).join('')}${t(`${s.x[0]!.name}, ${s.x[1]!.name} e ${s.x[2]!.name} estão trabalhando`, `${s.x[0]!.name}, ${s.x[1]!.name} and ${s.x[2]!.name} are working`, 'b')}</div>
    <div class="apr c${i}">${av('yardie')}<div class="ask">${t(s.q[0]!, s.q[1]!, 'b')}${t(s.r[0]!, s.r[1]!, 'p')}<div class="bts"><button class="btn sm sim" type="button">${t('Aprovar', 'Approve')}</button></div></div>
    <div class="feito">${t(s.ok[0]!, s.ok[1]!, 'b')}<p>${check}${t('Aprovado por você', 'Approved by you')}</p><div class="bts"><a class="btn sm ink" href="#instalar">${t('Instalar o alpha', 'Install the alpha')}</a></div></div></div>`).join('')}${alca}</div>
  <div class="pe"><a class="desce" href="#sobra">${t('Veja como funciona', 'See how it works')}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v15M5.500 13l6.500 6.500 6.500-6.500"/></svg></a>${pausa}</div>
  ${['leo', 'bia', 'nina', 'yardie'].map((i) => cursor(nomes[i], `ag ${i}`).replace('<span class="cur', `<span style="--c:${COR[i]}" class="cur`)).join('')}
</section>

<section class="sec sobra" id="sobra"><div class="in">
  <div class="sbh">${t('A IA responde. O trabalho continua com você.', 'AI replies. The work stays with you.', 'h2', 'data-r')}
    <div class="ia" data-r aria-label="Exemplo de conversa com uma IA comum">${t('Preciso divulgar a revisão de sábado.', 'I need to promote Saturday’s tune-ups.', 'p', 'class="me"')}${t('Claro! Aqui está uma sugestão de legenda. Agora é só adaptar, criar a imagem, publicar e responder os clientes.', 'Sure! Here is a caption idea. Now just adapt it, create the image, publish it and reply to your customers.', 'p')}</div></div>
  <div class="pilha"><p class="conta"><span class="num" aria-hidden="true">7</span><span class="leg"><span class="l0">${t('coisas ainda com você', 'things still on you')}</span><span class="l1">${t('coisa ainda com você', 'thing still on you')}</span></span></p>
    <ul>${sobra.map(([w, a, b]) => `<li data-w="${w}" data-n="${nomes[w]}" data-c="${COR[w]}"><span class="tx">${t(a, b)}</span><span class="quem">${av(w)}${t(`${nomes[w]} fez`, `${nomes[w]} did it`)}</span></li>`).join('')}<li class="fica"><span class="tx">${t('Aprovar e publicar', 'Approve and publish')}</span><span class="quem">${check}${t('Só isso fica com você', 'That is all you keep')}</span></li></ul>
    ${cursor('Léo', 'risca')}</div>
</div></section>

<section class="sec dois" id="computadores"><div class="in">
  <div class="copy">${t('Cada agente tem o próprio espaço de trabalho.', 'Every agent has its own workspace.', 'h2', 'data-r')}${t('Uma pasta e um navegador só dele. Ele lê arquivos, pesquisa, monta e entrega. Quando ele usa o navegador, você vê a tela e pode assumir o controle.', 'A folder and a browser of its own. It reads files, researches, builds and delivers. When it uses the browser, you see the screen and can take control.', 'p', 'class="lead" data-r')}</div>
  <div class="parede">${[T.arte, T.precos, T.pesquisa, T.agenda, T.contas, T.legenda].map((x) => make(x).replace('</article>', `${cursor('', 'voce').replace('</svg>', `</svg><b>${t('Você', 'You')}</b>`)}${ctl}</article>`)).join('')}</div>
  ${pausa}
</div></section>

<section class="sec limite" id="controle"><div class="in">
  <div class="lh">${t('O que é sensível espera o seu sim.', 'Anything sensitive waits for your yes.', 'h2', 'data-r')}${t('Rotina anda sozinha. Falar em nome da loja, só com o seu sim ou nas conversas que você puser no automático. Experimente decidir:', 'Routine work moves on its own. Speaking for the shop takes your yes, or a conversation you set to automatic. Try deciding:', 'p', 'class="lead" data-r')}</div>
  <div class="rs3">${riscos.map((r, i) => `<article class="rk ${i ? '' : 'auto'}" data-r style="--i:${i}"><header>${av(r.who)}<b>${nomes[r.who]}</b>${tag(r.tipo, r.n[0]!, r.n[1]!)}</header>${t(r.h[0]!, r.h[1]!, 'h3')}${t(r.m[0]!, r.m[1]!, 'p')}
    <div class="dec" aria-live="polite">${i ? `<div class="bts"><button class="btn sm s" type="button">${t('Aprovar', 'Approve')}</button><button class="btn sm n" type="button">${t('Negar', 'Deny')}</button></div>` : ''}<p class="rs">${check}${t(r.s[0]!, r.s[1]!)}</p>${i ? `<p class="rn">${t(r.d[0]!, r.d[1]!)} <button type="button" class="volt">${t('Decidir de novo', 'Decide again')}</button></p>` : ''}</div></article>`).join('')}</div>
  <div class="fins">${t('A meta: todo pedido termina de um destes dois jeitos', 'The goal: every request ends in one of these two ways', 'h3', 'data-r')}<dl><div data-r>${t('Entregue', 'Delivered', 'dt', 'class="g"')}${t('Você recebe o resultado, com cada critério conferido.', 'You get the result, with every criterion checked.', 'dd')}</div><div data-r style="--i:1">${t('Impedido', 'Blocked', 'dt', 'class="r"')}${t('Você recebe o motivo e o que falta para continuar.', 'You get the reason and what is needed to continue.', 'dd')}</div></dl></div>
</div></section>

<section class="virada" id="exemplo" aria-label="Exemplo: uma loja de bicicletas, da noite para a manhã">
  ${['night', 'morning'].map((n) => `<div class="half ${n}"><div class="shop"><span class="sign" aria-hidden="true">Ana Bikes</span></div></div>`).join('')}
  <div class="cp cn"><span class="mono">21:48</span>${t('Uma mensagem antes de dormir.', 'One message before bed.', 'h2')}</div><div class="cp cm"><span class="mono">07:02</span>${t('Um sim, e as respostas saem.', 'One yes, and the replies go out.', 'h2')}</div>
  <input type="range" min="0" max="100" step="0.1" value="100" aria-label="Arraste entre a noite e a manhã"><div class="edge" aria-hidden="true"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m8 7-5 5 5 5M16 7l5 5-5 5"/></svg></span></div>
</section>

<section class="sec caso"><div class="in">
  <div class="casoh">${t('O que estava pronto quando a loja abriu', 'What was ready when the shop opened', 'h2', 'data-r')}
  ${t('Exemplo fictício: uma loja de bicicletas prepara a revisão de sábado com um pedido só. O computador ficou ligado durante a noite.', 'Made-up example: a bike shop gets its Saturday tune-ups ready with a single request. The computer stayed on overnight.', 'p', 'class="lead" data-r')}</div>
  <div class="out3">
    <figure class="insta" data-r><div class="ig"><div class="igh"><span class="lg">A</span><b>Ana Bikes</b></div>${post()}
      <div class="igi" aria-hidden="true">${ic('<path class="heart" d="M12 20s-8-4.7-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.300 12 20 12 20Z"/>')}${ic('<path d="M21 11.500a8 8 0 0 1-11.700 7.100L4 20l1.400-5A8 8 0 1 1 21 11.500Z"/>')}${ic('<path d="M21 3 10 14M21 3l-7 18-4-7-7-4 18-7Z"/>')}</div>
      ${t('<b>Ana Bikes</b> Sua bike parada desde o mês passado? Sábado é dia de revisão completa: freios, marchas e corrente por R$&nbsp;120. Das 9h às 13h, por ordem de chegada.', '<b>Ana Bikes</b> Bike been sitting since last month? Saturday is full tune-up day: brakes, gears and chain for $45. From 9 to 1, first come, first served.', 'p', 'class="igc"')}</div>
      <figcaption>${av('bia')}${av('leo')}${t('Arte da Bia, legenda do Léo. Publicar é com você.', 'Artwork by Bia, caption by Léo. You publish it.')}</figcaption></figure>
    <figure class="mec" data-r style="--i:1"><div class="mph"><img src="asset:mechanic.webp" alt="" loading="lazy"></div>
      <div class="zap" data-r>${t('Oi! Quanto é a revisão de sábado?', 'Hi! How much is the Saturday tune-up?', 'p')}<p class="me dots" aria-hidden="true"><i></i><i></i><i></i></p>${t('Oi! Sai por R$&nbsp;120, com ajuste de freios, marchas e corrente. É das 9h às 13h, por ordem de chegada. Quer o endereço?', 'Hi! It is $45, covering brakes, gears and chain. From 9 to 1, first come, first served. Want the address?', 'p', 'class="me rs"')}${t('Quero! Passo aí cedo.', 'Yes! I will be there early.', 'p', 'class="fim"')}</div>
      <figcaption>${av('nina')}${t('Uma das 4 respostas da Nina, depois do sim', 'One of Nina’s 4 replies, after the yes')}</figcaption></figure>
  </div>
</div></section>

<section class="sec monte" id="equipe"><div class="in">
  <div class="mh">${t('O que você tiraria da sua frente?', 'What would you take off your plate?', 'h2', 'data-r')}${t('Toque no que mais pesa hoje. Os nomes são exemplos: o Yardie já vem instalado, e os outros agentes você cria.', 'Tap what weighs on you today. The names are examples: Yardie comes installed, and you create the other agents.', 'p', 'class="lead" data-r')}
    <div class="dores" role="group" aria-label="Tarefas">${equipe.map(([w, a, b], i) => `<button type="button" data-w="${w}" aria-pressed="${i < 2}">${av(w)}${t(a, b)}</button>`).join('')}</div>
    <a class="btn sig" href="#instalar">${t('Instalar o alpha', 'Install the alpha')}</a></div>
  <ul class="time" aria-live="polite">${[...equipe, ['yardie', '', '', 'Coordenação', 'Coordination', 'Recebe o pedido e chama os agentes certos.', 'Takes the request and brings in the right agents.'] as const].map(([w, , , r, re, d, de], i) => `<li data-w="${w}"><div class="big">${live(w!, i * 0.9)}</div><div><h3>${nomes[w!]}</h3>${t(r!, re!, 'p', 'class="role"')}${t(d!, de!, 'p')}</div></li>`).join('')}</ul>
</div></section>
${p.faq}
<section class="sec wait" id="instalar"><div class="in">
  <div class="turma">${t('Instale o alpha.', 'Install the alpha.', 'h2')}${t('É gratuito e roda no seu computador. O Claude Code instala com você e pergunta antes de instalar qualquer programa.', 'It is free and runs on your computer. Claude Code installs it with you and asks before installing any program.', 'p', 'class="lead"')}
    <ol>${[['Tenha o Claude Code com a sua conta e o Docker.', 'Have Claude Code with your account, and Docker.'], ['Cole a frase no Claude Code e siga as perguntas.', 'Paste the sentence into Claude Code and answer its questions.'], ['Crie a sua conta e mande um “oi” ao Yardie.', 'Create your account and say hi to Yardie.']].map(([a, b], i) => `<li><i>${i + 1}</i>${t(a!, b!)}</li>`).join('')}</ol></div>
  <div class="ficha">${t(FRASE[0], FRASE[1], 'p', 'class="frase mono"')}<div class="bts"><button class="btn sig copia" type="button">${t('Copiar frase', 'Copy sentence')}</button><a href="instalar/">${t('Requisitos e instalação sem IA', 'Requirements and installing without AI')}</a></div><p class="aviso">${t('Versão de teste: pode falhar e mudar sem aviso. Mantenha cópia do que importa.', 'Test version: it may fail and change without notice. Keep a copy of anything important.')}</p><p class="sr" role="status"></p></div>
</div></section>
</main>
${p.footer}`,
    style: `${cssTelas.replace('url(asset:post.webp)', 'var(--post)')}
:root { --post: url(asset:post.webp); --noite: url(asset:shop-night.webp); }
.nav { position: fixed; transition: background-color 250ms; } .nav.solid { background: var(--paper); }
section[id] { scroll-margin-top: 60px; }
/* 1. Abertura */
.um { position: relative; min-height: 100svh; padding: 92px var(--gut) 18px; display: grid; gap: 20px clamp(56px, 8vw, 136px); overflow: clip; background: #fff radial-gradient(#c3cfdd 1.3px, transparent 1.4px) 0 0 / 26px 26px; }
.um > * { position: relative; } .tinta { position: absolute !important; inset: 0; background: var(--signal); clip-path: circle(0 at 50% 50%); }
.um h1 { font-size: clamp(2.8rem, min(5vw, 8.4svh), 5.5rem); display: grid; max-width: 9em; } .tit > .gh, .tit > .vi { grid-area: 1 / 1; text-wrap: wrap; } .js .tit .gh { opacity: 0; } html:not(.js) .vi { display: none; }
.vi mark { background: none; color: inherit; } .vi mark.s { background: linear-gradient(transparent 20%, #b9cdf7 20%); } .vi > i { display: none; width: 0.05em; height: 0.8em; background: #8f2f8b; vertical-align: -0.06em; } .tit.sel .vi > i { display: inline-block; }
.led { margin-top: 16px; } .um .lead { max-width: 27em; font-size: clamp(1.0625rem, 1.4vw, 1.25rem); }
.js .pc:not(.tem, .tit) { visibility: hidden; }
.alca { position: absolute; inset: -9px; border: 2px solid var(--q, #1f57d3); opacity: 0; pointer-events: none; transition: opacity 180ms; } .sel > .alca { opacity: 1; } .alca i { position: absolute; width: 10px; height: 10px; background: #fff; border: 2px solid var(--q, #1f57d3); } .alca i:nth-child(1) { left: -6px; top: -6px; } .alca i:nth-child(2) { right: -6px; top: -6px; } .alca i:nth-child(3) { left: -6px; bottom: -6px; } .alca i:nth-child(4) { right: -6px; bottom: -6px; }
.tit, .led { --q: #8f2f8b; } .pede, .volta, .s0 { --q: #00693a; } .s2 { --q: #0b6f80; }
.cur.ag { position: absolute; left: 0; top: 0; z-index: 8; opacity: 0; transition: opacity 400ms; } .cur.ag.on { opacity: 1; } .cur.ag svg, .cur.ag b { animation: flutua 3.4s ease-in-out infinite; } @keyframes flutua { 50% { transform: translate(3px, 5px); } }
.um > .fios { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; } .f { fill: none; stroke-width: 6; stroke-linecap: round; stroke-dasharray: 1; stroke-dashoffset: 1; } .f0 { stroke: #8f2f8b; } .f1 { stroke: var(--cobalt); } .f2 { stroke: #0b6f80; }
.dividiu .f { stroke-dashoffset: 0; transition: stroke-dashoffset 700ms cubic-bezier(0.5, 0, 0.1, 1); } .f.p { stroke: #fff; stroke-width: 3; stroke-dasharray: 0.035 0.965; opacity: 0; } .dividiu:not(.pronto) .f.p { opacity: 1; transition: none; animation: corre 1.5s linear 700ms infinite; } @keyframes corre { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
.campo { display: flex; align-items: flex-end; gap: 12px; min-height: 104px; padding: 16px; background: #fff; border-radius: 16px; border: 2px solid var(--enamel); }
.txt { flex: 1; align-self: flex-start; font-size: 1.1875rem; line-height: 1.4; min-height: 2.8em; } .txt i { display: inline-block; width: 2px; height: 1.1em; margin-left: 2px; vertical-align: -0.18em; background: var(--cobalt); animation: pis 1s steps(1) infinite; } @keyframes pis { 50% { opacity: 0; } }
.env { width: 46px; height: 46px; flex: none; display: grid; place-items: center; border-radius: 12px; background: var(--sunk-deep); color: var(--muted); transition: background-color 250ms, color 250ms, transform 250ms var(--out); } .env svg { width: 24px; } .dividiu .env { background: var(--cobalt); color: #fff; } .aperta .env { transform: scale(0.86); }
.chips { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; } .chips > span { font-size: 0.9375rem; margin-right: 4px; } .chips button { min-height: 44px; padding: 0 14px; border-radius: 10px; border: 1.5px solid var(--on-signal); background: none; color: inherit; font-weight: 700; font-size: 0.9375rem; cursor: pointer; } .chips button:hover { background: rgb(255 255 255 / 0.5); } .chips button[aria-pressed="true"] { background: var(--enamel); border-color: var(--enamel); color: #fff; }
.slots { display: grid; gap: 14px; min-height: 0; } .slot { display: grid; min-height: 0; } .slot .tela { grid-area: 1 / 1; border: 1px solid var(--line-soft); opacity: 0; visibility: hidden; transition: opacity 350ms, visibility 0s 350ms; } .slot.tem .tela.vis { opacity: 1; visibility: visible; transition-delay: 0s; } .slot .tela:not(.go) .st { opacity: 0; }
.volta { display: grid; min-height: 132px; align-content: center; } .volta > div { grid-area: 1 / 1; opacity: 0; visibility: hidden; transform: translateY(12px); } .volta > div.vis { opacity: 1; visibility: visible; transform: none; transition: opacity 350ms, transform 600ms var(--out); }
.anda { display: flex; align-items: center; } .anda b { margin-left: 18px; line-height: 1.3; } .q { position: relative; margin-right: -6px; } .q .av { border: 2px solid var(--signal); width: 44px; height: 44px; } .q svg { position: absolute; right: -2px; bottom: -4px; width: 20px; border-radius: 50%; background: var(--ok); color: #fff; scale: 0; transition: scale 350ms var(--out); } .q.ok svg { scale: 1; }
.apr { display: flex; gap: 14px; } .apr b { font-size: 1.1875rem; line-height: 1.3; } .apr p { font-size: 0.9375rem; } .apr .bts { margin-top: 10px; } .apr .btn, .rk .btn { min-height: 44px; } .apr > div { flex: 1; } .apr .feito, .apr.ok .ask { display: none; } .apr.ok .feito { display: block; animation: poe 500ms var(--out); } .feito p { display: flex; gap: 6px; align-items: center; color: #005a2f; font-weight: 700; } .feito svg { width: 18px; }
.vis .sim { animation: chama 1.8s ease-in-out infinite; } @keyframes chama { 50% { box-shadow: 0 0 0 7px rgb(31 87 211 / 0.25); } }
.pe { display: flex; gap: 12px; align-items: center; }
@media (min-width: 900px) { .um { height: 100svh; min-height: 640px; max-height: 1080px; grid-template: auto auto 1fr auto / minmax(0, 1.05fr) minmax(0, 0.95fr); } .slots { grid-area: 1 / 2 / -1 / 3; grid-template-rows: repeat(3, minmax(0, 1fr)); padding-bottom: 8px; } .copy, .pede, .volta, .pe { grid-column: 1; } .volta { align-self: center; } }
@media (min-width: 900px) and (max-height: 800px) { .um { padding: 78px var(--gut) 8px; gap: 10px clamp(56px, 8vw, 120px); } .led { margin-top: 10px; } .campo { min-height: 84px; padding: 11px 14px; } .txt { font-size: 1.0625rem; } .chips { margin-top: 8px; } .chips > span { display: none; } .volta { min-height: 110px; } }
@media (max-width: 899px) { .fios { display: none; } .volta { order: 1; } .slots { order: 2; } .pe { order: 3; } .slot { height: 212px; } }

/* 2. O que sobra */
.sobra { background: var(--paper); } .sobra .in { display: grid; gap: clamp(44px, 6vw, 104px); } .sbh { display: grid; gap: 36px; align-content: center; }
.ia { display: grid; gap: 10px; max-width: 460px; } .ia p { justify-self: start; max-width: 88%; padding: 12px 16px; border-radius: 14px 14px 14px 4px; background: var(--sunk-deep); } .ia .me { justify-self: end; background: var(--enamel); color: #fff; border-radius: 14px 14px 4px 14px; }
.pilha { position: relative; } .conta { display: flex; align-items: flex-end; gap: 18px; margin-bottom: 14px; } .num { font-weight: 800; font-size: clamp(7rem, 15vw, 12.5rem); line-height: 0.74; letter-spacing: -0.06em; min-width: 0.6em; } .num.bate { animation: bate 320ms var(--out); } @keyframes bate { from { transform: translateY(-0.14em); } to { transform: none; } } .leg { display: grid; font-weight: 700; font-size: 1.375rem; line-height: 1.15; } .leg > * { grid-area: 1 / 1; align-self: end; max-width: 8em; } .leg .l1, .um-so .l0 { visibility: hidden; } .um-so .l1 { visibility: visible; }
.pilha li { display: flex; justify-content: space-between; align-items: center; gap: 14px; min-height: 58px; padding-block: 7px; border-top: 1px solid #c2cddb; font-size: clamp(1.0625rem, 1.5vw, 1.25rem); font-weight: 600; } .tx > span { background: linear-gradient(currentColor, currentColor) 0 56% / 0 2.5px no-repeat; transition: background-size 450ms var(--out), color 450ms; } .feita .tx > span { background-size: 100% 2.5px; color: #5b697e; }
.quem { display: flex; align-items: center; gap: 8px; font-size: 0.9375rem; font-weight: 700; white-space: nowrap; opacity: 0; transform: translateX(12px); } .quem .av { width: 34px; height: 34px; } .feita .quem { opacity: 1; transform: none; transition: opacity 300ms, transform 500ms var(--out); }
.pilha li.fica { border-radius: 12px; border-top-color: transparent; transition: background-color 500ms, padding 500ms var(--out); } .fica.feita { padding-block: 7px; } .fica .quem svg { width: 22px; } .pilha li.fica.feita { background: var(--signal); padding: 7px 18px; } .fica.feita .tx > span { background: none; color: inherit; font-weight: 800; } .cur.risca { left: 0; top: 0; opacity: 0; transition: opacity 300ms; } .cur.risca.on { opacity: 1; }
@media (min-width: 900px) { .sobra .in { grid-template-columns: 1fr 1fr; } }
/* 3. Computadores */
.dois { background: var(--enamel); color: #fff; } .dois .copy { display: grid; gap: 20px; margin-bottom: clamp(28px, 4vw, 52px); } .dois .lead { color: #ccd8e8; } .dois .pausa { margin: 10px 0 0 -14px; }
.parede { display: grid; gap: 12px; } .parede .tela { position: relative; cursor: pointer; } .parede .tela > header { min-height: 54px; }
.ctl { position: absolute; z-index: 4; right: 6px; top: 5px; min-height: 44px; padding: 0 16px; border: 0; border-radius: 10px; background: var(--cobalt); color: #fff; font-weight: 700; font-size: 0.9375rem; cursor: pointer; opacity: 0; transition: opacity 300ms, background-color 200ms; } .ctl:hover { background: #1948b4; } .foco .ctl { opacity: 1; } .ctl .k1, .meu .ctl .k0 { display: none; } .meu .ctl .k1 { display: inline; } .meu .ctl { background: var(--signal); color: var(--on-signal); }
.tela .cur.voce { opacity: 0 !important; --c: var(--signal); --ci: var(--on-signal); transition: none; } .tela.meu .cur.voce { opacity: 1 !important; } .tela.meu .tb .cur { opacity: 0 !important; } .cur.voce svg { stroke: var(--ink); } .tela.meu { outline: 4px solid var(--signal); outline-offset: -1px; } .meu * { animation-play-state: paused !important; } @media (hover: hover) { .meu .tb { cursor: none; } }
@media (min-width: 900px) { .dois .copy { grid-template-columns: 1.1fr 0.9fr; gap: 64px; align-items: end; } .foco .st { margin-right: 176px; } .parede { height: clamp(540px, 66svh, 680px); grid-template-columns: var(--cols, 1.9fr 1fr 1fr); grid-template-rows: var(--rows, 1.6fr 1fr); transition: grid-template-columns 900ms cubic-bezier(0.6, 0, 0.1, 1), grid-template-rows 900ms cubic-bezier(0.6, 0, 0.1, 1); } }
@media (max-width: 899px) { .ctl { top: auto; right: 12px; bottom: 12px; } .parede { display: flex; flex-direction: column; height: 640px; } .parede .tela { flex: 0.0001 1 54px; min-height: 54px; transition: flex-grow 700ms cubic-bezier(0.6, 0, 0.1, 1); } .parede .tela.foco { flex-grow: 1; } }
/* 4. Controle */
.limite { background: var(--sunk); } .lh { display: grid; gap: 20px; } .lh h2 { max-width: 12em; } .lh .lead { color: var(--muted); }
.rs3 { display: grid; gap: 14px; margin-top: clamp(36px, 4vw, 56px); } .rk { display: flex; flex-direction: column; background: var(--surface); border-radius: 16px; padding: 20px; } .rk header { display: flex; align-items: center; gap: 10px; margin-bottom: 18px; } .rk header .tag { margin-left: auto; } .rk h3 { margin-bottom: 6px; } .rk > p { color: var(--muted); } .dec { display: grid; margin-top: auto; padding-top: 22px; } .dec > * { grid-area: 1 / 1; align-self: center; } .dec .bts { display: flex; gap: 8px; } .rk .n { background: var(--sunk-deep); color: var(--ink); } .rk .n:hover { background: #cfd9e5; }
.dec p { visibility: hidden; font-weight: 700; min-height: 52px; align-content: center; } .dec .rs { display: flex; align-items: center; gap: 8px; color: var(--ok); } .rs svg { width: 22px; flex: none; } .rk.sim1 .rs, .rk.nao1 .rn { visibility: visible; animation: poe 450ms var(--out); } .rk.sim1 .bts, .rk.nao1 .bts { visibility: hidden; } .volt { border: 0; background: none; padding: 6px 0; color: var(--cobalt); font-weight: 700; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.fins { margin-top: clamp(56px, 7vw, 96px); } .fins dl { display: grid; gap: 8px 48px; margin: 18px 0 0; } .fins dt { font-weight: 800; font-size: clamp(2.5rem, 6vw, 5rem); letter-spacing: -0.04em; line-height: 1.05; } .fins .g { color: var(--ok); } .fins .r { color: var(--danger); } .fins dd { max-width: 26em; font-size: 1.125rem; }
@media (min-width: 900px) { .rs3 { grid-template-columns: repeat(3, 1fr); } .fins dl { grid-template-columns: 1fr 1fr; } }
/* 5. Noite e manhã */
.virada { --x: 100%; position: relative; height: min(92svh, 900px); overflow: hidden; background: var(--night); color: #fff; } .half { position: absolute; inset: 0; overflow: hidden; } .half.morning { clip-path: inset(0 0 0 var(--x)); } .virada::after { content: ""; position: absolute; inset: 45% 0 0; background: linear-gradient(rgb(3 12 29 / 0), rgb(3 12 29 / 0.72)); }
.shop { position: absolute; left: 50%; top: 50%; width: max(100vw, 163.6svh); aspect-ratio: 16 / 9; translate: -50% -50%; container-type: inline-size; background: var(--noite) 50% / cover; } .morning .shop { background: url(asset:shop-morning.webp) 50% / cover; filter: brightness(1.6) saturate(1.05); } .half.night .shop { filter: brightness(0.62); }
.sign { position: absolute; left: 50.2%; top: 25%; translate: -50% -50%; font-weight: 800; font-size: 4.4cqw; letter-spacing: -0.02em; line-height: 1; color: #d9c690; white-space: nowrap; } .night .sign { color: #8d8468; }
.cp { position: absolute; z-index: 1; bottom: clamp(24px, 6svh, 64px); width: calc(50% - var(--gut) - 14px); transition: opacity 300ms; } .cn { left: var(--gut); } .cm { right: var(--gut); text-align: right; } .cp .mono { display: block; font-size: clamp(2.9rem, 9vw, 8.5rem); line-height: 0.95; letter-spacing: -0.07em; } .cp h2 { font-size: clamp(1.1875rem, 2.7vw, 2.4rem); line-height: 1.1; margin-top: 10px; } .cm .mono { color: var(--signal); } .so-noite .cm, .so-manha .cn { opacity: 0; }
.virada input { position: absolute; z-index: 3; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: ew-resize; touch-action: pan-y; -webkit-appearance: none; appearance: none; } .virada input::-webkit-slider-thumb { -webkit-appearance: none; width: 52px; height: 100vh; } .virada input::-moz-range-thumb { width: 52px; height: 100vh; border: 0; }
.edge { position: absolute; z-index: 2; top: 0; bottom: 0; left: var(--x); width: 4px; margin-left: -2px; background: var(--signal); pointer-events: none; } .edge span { position: absolute; left: 50%; top: 46%; translate: -50% -50%; width: 52px; height: 52px; display: grid; place-items: center; border-radius: 50%; background: var(--signal); color: var(--on-signal); } .edge svg { width: 28px; } input:focus-visible + .edge span { outline: 3px solid #fff; outline-offset: 3px; }
/* 6. Resultado */
.ab, .post { position: relative; aspect-ratio: 4 / 5; container-type: inline-size; overflow: hidden; background: #fff; color: var(--enamel); }
.ph { background: var(--post) 50% 100% / cover; } .post .ph { position: absolute; inset: 0; }
p.ttl { position: absolute; left: 7cqw; top: 7cqw; font-weight: 800; font-size: 14.6cqw; line-height: 0.92; letter-spacing: -0.05em; white-space: pre-line; } .ab .ttl { min-width: 60cqw; min-height: 1.84em; outline: 2px solid transparent; outline-offset: 5px; } .ab .ttl.edit { outline-color: var(--cobalt); }
p.selo { position: absolute; right: 6cqw; top: 7cqw; width: 25cqw; height: 25cqw; display: grid; place-items: center; border-radius: 50%; background: var(--enamel); color: var(--signal); font-weight: 800; font-size: 6.6cqw; letter-spacing: -0.03em; line-height: 1; rotate: 8deg; }
p.rod { position: absolute; left: 7cqw; right: 7cqw; bottom: 5cqw; display: flex; justify-content: space-between; align-items: baseline; font-size: 5cqw; line-height: 1; font-weight: 700; } .rod b { font-weight: 800; }
.ay-vbob { animation: bob 3.2s ease-in-out infinite; animation-delay: calc(var(--d, 0) * -1s); } .ay-vblink { transform-box: fill-box; transform-origin: center; animation: pisca 5s infinite; animation-delay: calc(var(--d, 0) * -1s); }
@keyframes bob { 50% { transform: translateY(2.6px); } } @keyframes pisca { 0%, 94%, 100% { transform: scaleY(1); } 97% { transform: scaleY(0.08); } } .crew li p { color: var(--muted); } .crew .role { font-weight: 700; color: var(--ink) !important; margin-bottom: 6px; }
.caso { background: var(--paper); }
.casoh { display: grid; gap: 24px; } .casoh .lead { color: var(--muted); }
.casoh h2 { font-size: clamp(2.375rem, 6.4vw, 5.5rem); letter-spacing: -0.04em; }
.out3 { display: grid; gap: 40px; margin-top: clamp(44px, 6vw, 80px); }
.caso figcaption { display: flex; align-items: center; gap: 10px; margin-top: 14px; color: var(--muted); font-size: 0.9375rem; } .caso figcaption .av { width: 32px; height: 32px; }
.ig { background: var(--surface); border: 1px solid var(--line-soft); border-radius: 18px; overflow: hidden; } .igh { display: flex; align-items: center; gap: 10px; padding: 12px 16px; } .lg { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: var(--enamel); color: var(--signal); font-weight: 800; }
.igi { display: flex; gap: 14px; padding: 12px 16px 4px; } .igi svg { width: 26px; display: block; } .heart { transform-origin: 12px 13px; } .insta.on .heart { animation: pulsa 700ms var(--out) 1.3s both; } @keyframes pulsa { 0% { transform: scale(1); } 40% { transform: scale(1.4); fill: #e0334b; stroke: #e0334b; } 100% { transform: scale(1); fill: #e0334b; stroke: #e0334b; } }
.igc { padding: 4px 16px 18px; font-size: 0.9375rem; } .insta .post .ttl, .insta .post .selo, .insta .post .rod { margin: 0; }
.mec { align-self: end; } .mph { overflow: hidden; border-radius: 18px; aspect-ratio: 5 / 4; } .mph img { width: 100%; height: 124%; object-fit: cover; display: block; will-change: transform; }
.zap { position: relative; display: grid; gap: 10px; margin: -72px 0 0 clamp(16px, 6vw, 88px); background: var(--sunk); border-radius: 18px; padding: clamp(18px, 2.4vw, 28px); } .zap p { grid-column: 1; justify-self: start; max-width: 32em; background: var(--surface); border-radius: 12px; padding: 12px 16px; } .zap .me { justify-self: end; background: #d5efdf; margin-left: 12%; }
.js .zap p { opacity: 0; } .zap.on p { animation: chega 600ms var(--out) 0.1s both; } @keyframes chega { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } } .zap .dots { grid-row: 2; align-self: start; display: flex; gap: 5px; } .zap .rs { grid-row: 2; } .zap.on .dots { animation: digita 1.3s 0.7s both; } .zap.on .rs { animation-delay: 2s; } .zap.on .fim { animation-delay: 3.1s; }
.dots i { width: 8px; height: 8px; border-radius: 50%; background: #5f8f74; animation: bob 700ms ease-in-out infinite; } .dots i:nth-child(2) { animation-delay: 120ms; } .dots i:nth-child(3) { animation-delay: 240ms; } @keyframes digita { 0%, 100% { opacity: 0; } 12%, 88% { opacity: 1; } }
@media (min-width: 900px) { .out3 { grid-template-columns: 0.78fr 1.22fr; gap: clamp(48px, 6vw, 96px); } }
/* 7. Equipe */
.monte { background: var(--cobalt); color: #fff; } .monte .in { display: grid; gap: clamp(40px, 6vw, 88px); } .mh { display: grid; gap: 20px; align-content: start; justify-items: start; } .monte :focus-visible { outline-color: var(--signal); }
.dores { display: flex; flex-wrap: wrap; gap: 10px; margin: 8px 0 12px; } .dores button { min-height: 50px; padding: 0 18px; border-radius: 12px; border: 2px solid #fff; background: none; color: #fff; font-weight: 700; cursor: pointer; transition: background-color 200ms, color 200ms, transform 200ms var(--out); } .dores button:hover { background: rgb(255 255 255 / 0.15); } .dores button { display: inline-flex; align-items: center; gap: 9px; } .dores .av { width: 32px; height: 32px; margin-left: -8px; display: none; } .dores button[aria-pressed="true"] .av { display: block; animation: entra 400ms var(--out); } .dores button:active { transform: scale(0.96); } .dores button[aria-pressed="true"] { background: #fff; color: #173f9b; }
.time { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr)); gap: 12px; align-content: start; } .time li { display: flex; gap: 14px; align-items: center; background: var(--surface); color: var(--ink); border-radius: 16px; padding: 12px; font-size: 0.9375rem; line-height: 1.35; } .js .time li:not(.on) { display: none; } .time li.on { animation: entra 550ms var(--out); } @keyframes entra { from { opacity: 0; transform: translateY(26px) scale(0.94); } } .time .big { width: 92px; flex: none; } .time .big svg { display: block; width: 100%; height: auto; border-radius: 16%; } .time .role { font-weight: 700; margin-bottom: 3px; } .time p:last-child { color: var(--muted); }
@media (min-width: 900px) { .monte .in { grid-template-columns: 0.85fr 1.15fr; min-height: 470px; } }
/* 9. Lista de espera */
.wait { background: linear-gradient(90deg, rgb(3 12 29 / 0.93), rgb(3 12 29 / 0.8)), var(--noite) 50% 40% / cover; } .turma ol { display: grid; gap: 14px; margin-top: 32px; } .turma li { display: flex; gap: 14px; align-items: flex-start; font-size: 1.125rem; line-height: 1.4; } .turma li i { flex: none; width: 30px; height: 30px; display: grid; place-items: center; border-radius: 50%; border: 2px solid var(--signal); color: var(--signal); font-style: normal; font-weight: 800; font-size: 0.9375rem; line-height: 1; }
.ficha { display: grid; gap: 22px; align-content: center; } .frase { padding: 22px; border-radius: 14px; background: rgb(3 12 29 / 0.72); border: 1px solid #7d93b3; font-size: 1rem; line-height: 1.6; overflow-wrap: anywhere; } .ficha .bts { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 22px; } .ficha a { min-height: 44px; display: inline-flex; align-items: center; font-weight: 700; }
.aviso { font-size: 0.9375rem; color: #c4d0e0; }
@media (prefers-reduced-motion: reduce) { .dividiu .f { transition: none; } .js .zap p { opacity: 1; } .zap .dots { display: none !important; } .heart { fill: #e0334b; stroke: #e0334b; } }`,
    script: `
/* Cada cena só corre quando está na tela, com a aba aberta e sem pausa. */
let parado = false;
const cenas = [];
const daCena = (a) => !(a instanceof CSSAnimation) && !(a instanceof CSSTransition);
function cena(el, inicia) {
  let vis = false, foi = false;
  const c = { el, ativo: () => !parado && vis && !document.hidden };
  c.ritmo = () => {
    const on = c.ativo();
    el.classList.toggle('parado', !on);
    for (const a of el.getAnimations({ subtree: true })) if (daCena(a)) {
      if (!on && a.playState === 'running') a.pause();
      else if (on && a.playState === 'paused' && !a.effect.target.closest('.meu')) a.play();
    }
    if (on && !foi) { foi = true; inicia(c); }
  };
  c.espera = (ms, vivo = () => true) => new Promise((ok) => {
    let resta = reduced ? 0 : ms, antes = performance.now();
    const passo = (t) => { if (c.ativo()) resta -= Math.min(100, t - antes); antes = t; if (!vivo()) return; resta <= 0 ? ok() : requestAnimationFrame(passo); };
    requestAnimationFrame(passo);
  });
  c.move = (e, q, ms) => { if (reduced) return; const a = e.animate(q, { duration: ms, easing: 'linear', fill: 'both' }); if (!c.ativo()) a.pause(); };
  c.trabalha = async (e, vivo) => {
    e.classList.remove('go', 'fim'); void e.offsetWidth; e.classList.add('go');
    const m = $('.tb .cur', e), ps = JSON.parse(e.dataset.path), T = 5, ult = ps.at(-1);
    m.getAnimations().forEach((a) => daCena(a) && a.cancel());
    c.move(m, ps.map(([t, x, y]) => ({ offset: t / T, left: x + '%', top: y + '%', easing: 'cubic-bezier(0.3, 0, 0.1, 1)' })).concat({ offset: 1, left: ult[1] + '%', top: ult[2] + '%' }), T * 1000);
    await c.espera(T * 1000 + 100, vivo);
    e.classList.add('fim');
  };
  new IntersectionObserver(([e]) => { vis = e.isIntersecting; c.ritmo(); }, { rootMargin: '-22% 0px -22% 0px' }).observe(el);
  cenas.push(c);
  return c;
}
document.addEventListener('visibilitychange', () => cenas.forEach((c) => c.ritmo()));
$$('.pausa').forEach((b) => b.addEventListener('click', () => { parado = !parado; $$('.pausa').forEach((x) => x.setAttribute('aria-pressed', String(parado))); cenas.forEach((c) => c.ritmo()); }));
const E = 'cubic-bezier(0.45, 0, 0.1, 1)';
/* Cursor com nome, em coordenadas da cena. */
const ponto = (raiz, el, fx, fy) => { let x = 0, y = 0; for (let e = el; e && e !== raiz; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; } return [x + el.offsetWidth * fx, y + el.offsetHeight * fy]; };
function vai(c, m, x, y, ms) {
  x = Math.min(x, c.el.clientWidth - 84);
  m.el.classList.add('on');
  m.el.getAnimations().forEach((a) => daCena(a) && a.cancel());
  const de = 'translate(' + m.x + 'px,' + m.y + 'px)', para = 'translate(' + x + 'px,' + y + 'px)';
  m.el.style.transform = para; m.x = x; m.y = y;
  c.move(m.el, [{ transform: de, easing: E }, { transform: para }], ms);
}

/* 1. A página se monta e recebe o pedido */
{
const heroi = $('.heroi');
const TIT = { pt: ['Agentes que ', 'respondem.', 'terminam o trabalho.'], en: ['Agents that ', 'reply.', 'finish the job.'] };
const TXT = { pt: ['Sábado tem revisão completa a R$ 120. Preciso do post, da arte e de responder quem perguntou.', 'Organize a semana da oficina, confira quem já pagou e avise os clientes.', 'Os pneus aro 29 estão acabando. Ache o melhor preço e deixe o pedido pronto.'],
  en: ['Full tune-ups for $45 this Saturday. I need the post, the artwork and replies to everyone who asked.', 'Organise the workshop week, check who has paid and let customers know.', 'We are running out of 29-inch tyres. Find the best price and get the order ready.'] };
const tit = $('.tit'), [v, marca] = $('.vi').children, led = $('.led'), pede = $('.pede'), volta = $('.volta'), tinta = $('.tinta'), campo = $('.campo'), txt = $('.txt span');
const chips = $$('.chips button'), slots = $$('.slot'), aprs = $$('.apr'), andas = $$('.anda');
const cur = Object.fromEntries(['leo', 'bia', 'nina', 'yardie'].map((n) => [n, { el: $('.ag.' + n), x: 0, y: 0 }]));
const some = (m) => m.el.classList.remove('on');
let c, vez = 0, montada = false;
const em = (el, fx, fy) => ponto(heroi, el, fx, fy);
function fios() {
  const h = heroi.getBoundingClientRect(), r0 = campo.getBoundingClientRect();
  slots.forEach((s, i) => {
    const r = s.getBoundingClientRect(), x0 = r0.right - h.left, y0 = r0.top + r0.height * (0.3 + i * 0.2) - h.top, x1 = r.left - h.left, y1 = r.top + 27 - h.top;
    const m = x0 + (x1 - x0) * [0.66, 0.5, 0.34][i], dir = Math.sign(y1 - y0) || 1, q = Math.min(16, Math.abs(y1 - y0) / 2, (x1 - x0) * 0.3);
    const d = 'M' + x0 + ' ' + y0 + 'H' + (m - q) + 'Q' + m + ' ' + y0 + ' ' + m + ' ' + (y0 + dir * q) + 'V' + (y1 - dir * q) + 'Q' + m + ' ' + y1 + ' ' + (m + q) + ' ' + y1 + 'H' + x1;
    $$('.f' + i, heroi).forEach((p) => { p.setAttribute('d', d); p.setAttribute('pathLength', '1'); });
  });
}
new ResizeObserver(fios).observe(heroi);
async function arrasta(m, el, dx, dy, fx, fy, ms = 800) {
  const [x, y] = em(el, fx, fy);
  vai(c, m, x + dx, y + dy, 420); await c.espera(430);
  el.classList.add('tem', 'sel');
  c.move(el, [{ transform: 'translate(' + dx + 'px,' + dy + 'px)', easing: E }, { transform: 'none' }], ms);
  vai(c, m, x, y, ms); await c.espera(ms + 60);
  el.classList.remove('sel');
}
async function digita(alvo, s, ms) { if (!reduced) for (let n = 1; n <= s.length; n++) { alvo.textContent = s.slice(0, n); await c.espera(ms); } alvo.textContent = s; }
const titulo = () => { v.textContent = TIT[lang][0]; marca.textContent = TIT[lang][2]; };
const mostra = (i) => $$('.slot .tela').forEach((e) => { e.classList.remove('go', 'fim'); e.classList.toggle('vis', e.classList.contains('c' + i)); });
async function monta() {
  mostra(0);
  if (reduced) { titulo(); $$('.pc', heroi).forEach((e) => e.classList.add('tem')); tinta.style.clipPath = 'none'; montada = true; return roda(0); }
  const w = heroi.clientWidth, h = heroi.clientHeight;
  Object.assign(cur.leo, { x: -60, y: h * 0.6 }); Object.assign(cur.bia, { x: w, y: h * 0.2 }); Object.assign(cur.nina, { x: w, y: h * 0.9 }); Object.assign(cur.yardie, { x: w * 0.6, y: h });
  const texto = (async () => {
    await c.espera(200); vai(c, cur.leo, ...em(tit, 0.02, 0.2), 500); await c.espera(420);
    tit.classList.add('sel'); vai(c, cur.leo, ...em(tit, 0.7, 0.98), 1100);
    const [a, b, d] = TIT[lang]; await digita(v, a, 34); await digita(marca, b, 38);
    await c.espera(480); marca.className = 's'; await c.espera(480); marca.className = ''; marca.textContent = '';
    await digita(marca, d, 34); await c.espera(150); tit.classList.remove('sel');
    await arrasta(cur.leo, led, -50, 50, 0.6, 0.98, 650);
  })();
  const arte = (async () => {
    await c.espera(500); await arrasta(cur.bia, slots[1], 220, -30, 0.3, 0.6);
    await c.espera(1100);
    const at = ' at ' + cur.bia.x + 'px ' + cur.bia.y + 'px)';
    tinta.style.clipPath = 'none';
    c.move(tinta, [{ clipPath: 'circle(0px' + at, easing: E }, { clipPath: 'circle(' + Math.hypot(w, h) + 'px' + at }], 1000);
  })();
  const resto = (async () => { await c.espera(900); await arrasta(cur.nina, slots[2], 200, 80, 0.4, 0.7); })();
  const chefe = (async () => { await c.espera(1300); await arrasta(cur.yardie, slots[0], 160, -90, 0.5, 0.6); })();
  await Promise.all([texto, arte, resto, chefe]);
  // Cada um volta para o próprio computador; o Yardie traz o campo de pedido.
  vai(c, cur.leo, ...em(slots[0], 0.4, 0.6), 800); vai(c, cur.bia, ...em(slots[1], 0.5, 0.6), 600); vai(c, cur.nina, ...em(slots[2], 0.5, 0.6), 600);
  setTimeout(() => [cur.leo, cur.bia, cur.nina].forEach(some), 900);
  await arrasta(cur.yardie, pede, -40, 130, 0.5, 0.5, 700);
  some(cur.yardie); volta.classList.add('tem'); montada = true;
  if (!vez) roda(0);
}
async function roda(i) {
  const eu = ++vez, vivo = () => eu === vez;
  chips.forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
  heroi.classList.remove('dividiu', 'pronto'); some(cur.yardie);
  [...aprs, ...andas].forEach((e) => e.classList.remove('vis', 'ok')); $$('.q', heroi).forEach((e) => e.classList.remove('ok'));
  mostra(i);
  const s = TXT[lang][i];
  if (!reduced) for (let n = 0; n <= s.length; n += 2) { txt.textContent = s.slice(0, n + 1); await c.espera(20, vivo); }
  txt.textContent = s;
  await c.espera(300, vivo);
  heroi.classList.add('aperta'); await c.espera(140, vivo); heroi.classList.remove('aperta');
  fios(); heroi.classList.add('dividiu'); andas[i].classList.add('vis');
  await c.espera(550, vivo);
  await Promise.all(slots.map(async (x, n) => { await c.espera(n * 380, vivo); await c.trabalha($('.tela.c' + i, x), vivo); $$('.q', andas[i])[n].classList.add('ok'); }));
  await c.espera(500, vivo);
  heroi.classList.add('pronto'); andas[i].classList.remove('vis'); aprs[i].classList.add('vis');
  if (reduced) return;
  const [x, y] = em($('.sim', aprs[i]), 1, 0.7);
  Object.assign(cur.yardie, { x: x + 200, y: y + 120 }); vai(c, cur.yardie, x + 14, y, 700);
}
chips.forEach((b, i) => b.addEventListener('click', () => roda(i)));
aprs.forEach((a) => $('.sim', a).addEventListener('click', () => { a.classList.add('ok'); some(cur.yardie); $('.feito a', a).focus({ preventScroll: true }); }));
$('.lang').addEventListener('click', () => { if (montada) { titulo(); roda(Math.max(0, chips.findIndex((b) => b.getAttribute('aria-pressed') === 'true'))); } });
let larg = innerWidth;
addEventListener('resize', () => { if (innerWidth !== larg) { larg = innerWidth; Object.values(cur).forEach(some); } });
c = cena(heroi, () => document.fonts.ready.then(monta));
}

/* 2. A lista encolhe de 7 para 1 */
{
const pilha = $('.pilha'), num = $('.num'), lis = $$('li', pilha), m = { el: $('.risca'), x: 0, y: 0 };
const c = cena(pilha, async () => {
  m.x = pilha.clientWidth * 0.8; m.y = pilha.clientHeight;
  await c.espera(1500);
  for (const [i, li] of lis.entries()) {
    if (li.dataset.w) {
      $('b', m.el).textContent = li.dataset.n; m.el.style.setProperty('--c', li.dataset.c);
      const [x, y] = ponto(pilha, li, 0, 0.5), tx = $('.tx', li);
      vai(c, m, x, y, 380); await c.espera(390);
      li.classList.add('feita'); vai(c, m, x + Math.min(tx.offsetWidth, pilha.clientWidth * 0.62), y, 400);
      num.textContent = String(lis.length - 1 - i); num.classList.remove('bate'); void num.offsetWidth; num.classList.add('bate');
      if (i === lis.length - 2) pilha.classList.add('um-so');
      await c.espera(560);
    } else { m.el.classList.remove('on'); await c.espera(250); li.classList.add('feita'); }
  }
});
}

/* 3. Os computadores */
{
const ts = $$('.parede .tela'), parede = $('.parede'), livre = (e) => !e.classList.contains('meu');
let foco = -1, segura = 0;
const solta = (e) => { if (livre(e)) return; e.classList.remove('meu'); c.ritmo(); };
function foca(i) {
  if (i === foco) return;
  foco = i;
  ts.forEach((e, n) => { e.classList.toggle('foco', n === i); if (n !== i) solta(e); });
  const cs = [1, 1, 1], r = [1, 1]; cs[i % 3] = 1.9; r[Math.floor(i / 3)] = 1.6;
  parede.style.setProperty('--cols', cs.map((x) => x + 'fr').join(' ')); parede.style.setProperty('--rows', r.map((x) => x + 'fr').join(' '));
}
const c = cena(parede, () => {
  ts.forEach(async (e, i) => { await c.espera(i * 500); while (true) { await c.trabalha(e); if (reduced) return; do await c.espera(2600 + (i % 3) * 900); while (!livre(e)); } });
  if (!reduced) (async () => { while (true) { await c.espera(1000); if (segura > 0 || !ts.every(livre)) { segura--; continue; } await c.espera(4800); if (segura <= 0 && ts.every(livre)) foca({ 0: 4, 4: 2, 2: 3, 3: 1, 1: 5, 5: 0 }[foco]); } })();
});
ts.forEach((e, i) => {
  const eu = $('.voce', e), segue = (ev) => { const r = e.getBoundingClientRect(); eu.style.left = clamp(ev.clientX - r.left, 0, r.width) + 'px'; eu.style.top = clamp(ev.clientY - r.top, 0, r.height) + 'px'; };
  e.addEventListener('click', () => { segura = 14; foca(i); });
  e.addEventListener('focusin', () => { segura = 14; foca(i); });
  e.addEventListener('pointermove', segue);
  $('.ctl', e).addEventListener('click', (ev) => {
    ev.stopPropagation(); segura = 14; foca(i);
    if (!livre(e)) return solta(e);
    e.classList.add('meu'); $('.tb .cur', e).getAnimations().forEach((a) => daCena(a) && a.playState === 'running' && a.pause());
    if (ev.detail) segue(ev); else { eu.style.left = '50%'; eu.style.top = '55%'; }
  });
});
foca(0);
}

/* 4. Decidir */
{
const c = cena($('.rs3'), async () => { await c.espera(1100); $('.rk.auto').classList.add('sim1'); });
$$('.rk:not(.auto)').forEach((r) => {
  $('.s', r).addEventListener('click', () => r.classList.add('sim1'));
  $('.n', r).addEventListener('click', () => { r.classList.add('nao1'); $('.volt', r).focus({ preventScroll: true }); });
  $('.volt', r).addEventListener('click', () => { r.classList.remove('nao1'); $('.s', r).focus({ preventScroll: true }); });
});
}

/* 5. A noite vira manhã; depois quem arrasta é o visitante */
{
const sec = $('.virada'), inp = $('input', sec);
let meu = false;
const poe = (x) => { inp.value = String(x); sec.style.setProperty('--x', 'calc(26px + ' + x / 100 + ' * (100% - 52px))'); sec.classList.toggle('so-noite', x > 72); sec.classList.toggle('so-manha', x < 28); };
poe(100);
inp.addEventListener('input', () => { meu = true; poe(Number(inp.value)); });
const c = cena(sec, async () => {
  await c.espera(900, () => !meu);
  if (reduced) return poe(50);
  for (let k = 0; k < 1; k += 1 / 130) { await c.espera(1, () => !meu); poe(k < 0.72 ? lerp(100, 6, smooth(k / 0.72)) : lerp(6, 50, smooth((k - 0.72) / 0.28))); }
  poe(50);
});
}

/* 7. A equipe muda com a escolha */
{
const bs = $$('.dores button');
const pinta = () => {
  const on = new Set(['yardie', ...bs.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.w)]);
  $$('.time li').forEach((e) => e.classList.toggle('on', on.has(e.dataset.w)));
};
bs.forEach((b) => b.addEventListener('click', () => { b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); pinta(); }));
pinta();
}

/* 9. Copiar a frase; sem permissão, deixa selecionada */
{
const b = $('.copia'), frase = $('.frase'), rotulo = $('span', b);
b.addEventListener('click', async () => {
  let ok = true;
  try { await navigator.clipboard.writeText(frase.textContent); } catch { ok = false; getSelection().selectAllChildren(frase); }
  const en = lang === 'en';
  rotulo.textContent = $('#instalar [role=status]').textContent = ok ? (en ? 'Copied' : 'Copiado') : (en ? 'Selected: copy it now' : 'Selecionada: copie agora');
  setTimeout(() => { rotulo.textContent = lang === 'en' ? rotulo.dataset.en : rotulo.dataset.pt ?? 'Copiar frase'; }, 2000);
});
}
{
const mph = $('.mph'), mimg = $('img', mph), nav = $('.nav'), h0 = $('.heroi');
subs.push(() => {
  nav.classList.toggle('solid', h0.getBoundingClientRect().bottom < 70);
  const r = mph.getBoundingClientRect(), h = innerHeight;
  if (!reduced && r.bottom > 0 && r.top < h) mimg.style.transform = 'translate3d(0,' + -range(r.top, h, -r.height) * 19 + '%,0)';
});
}`,
  };
};
