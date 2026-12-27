import type { Kit } from '../build';

/** Telas dos agentes: miniaturas em HTML que trabalham quando `.go` entra e terminam em `.fim`. */
export type Tela = { kind: string; who: string; name: string; pt: string; en: string; body: string; path: number[][] };

export const cursor = (name = '', cls = '') =>
  `<span class="cur ${cls}" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 2l15 11-7 1-4 7L4 2Z"/></svg>${name ? `<b>${name}</b>` : ''}</span>`;

export const telas = ({ t, av, tag }: Kit) => {
  const a = (at: number, html: string, cls = '', el = 'div') => `<${el} class="a ${cls}" style="--t:${at}">${html}</${el}>`;

  const texto = (title: [string, string], ls: [string, string][]) =>
    `<div class="doc">${t(title[0], title[1], 'h4')}${ls.map(([x, y], i) => `<p class="ln" style="--t:${0.5 + i * 1.05}">${t(x, y)}</p>`).join('')}</div>`;

  const arte = () => `<div class="art"><div class="post2">${a(0.5, '', 'ph')}${a(1.7, t('Revisão<br>completa', 'Full<br>tune-up'), 'tt')}${a(2.9, t('R$&nbsp;120', '$45'), 'sl')}${a(3.8, `<b>Ana Bikes</b>${t('Sábado, 9h às 13h', 'Saturday, 9 to 1')}`, 'rd')}</div>
    <ul>${[['Foto', 'Photo', 0.5], ['Título', 'Title', 1.7], ['Preço', 'Price', 2.9], ['Rodapé', 'Footer', 3.8]].map(([x, y, s]) => a(s as number, t(x as string, y as string), '', 'li')).join('')}</ul></div>`;

  const chat = (ms: [string, string, boolean][]) => `<div class="chat"><ul>${['Marcos', 'Paula', 'Davi', 'Lúcia'].map((n, i) => `<li><i>${n[0]}</i><span>${n}</span>${a(1.6 + i * 0.9, '', 'ok')}</li>`).join('')}</ul>
    <div>${ms.map(([x, y, me], i) => a(0.3 + i * 1.3, t(x, y), me ? 'b me' : 'b')).join('')}</div></div>`;

  const planilha = (head: [string, string][], rows: string[][]) => `<table class="pl"><thead><tr>${head.map(([x, y]) => t(x, y, 'th')).join('')}</tr></thead><tbody>${rows.map((r, i) =>
    `<tr>${r.map((c, k) => { const [x, y = x] = c.split('|'); return `<td>${a(0.4 + i * 0.8 + k * 0.2, t(x as string, y as string), k === 2 ? 'pill' : '')}</td>`; }).join('')}</tr>`).join('')}</tbody></table>`;

  const agenda = () => `<div class="ag">${[['Seg', 'Mon'], ['Ter', 'Tue'], ['Qua', 'Wed'], ['Qui', 'Thu'], ['Sex', 'Fri']].map(([x, y], d) => `<div>${t(x as string, y as string, 'h5')}${[
    [[8, 30, 'Marcos', 0.4], [52, 26, 'Paula', 2.4]], [[20, 34, 'Davi', 1]], [[4, 26, 'Lúcia', 1.6], [44, 38, 'Rita', 3.4]], [[30, 30, 'Caio', 2.9]], [[10, 28, 'Joana', 3.9], [56, 26, 'Beto', 4.3]],
  ][d]!.map(([top, h, n, at], k) => `<div class="a ev c${(d + k) % 3}" style="--t:${at};top:${top}%;height:${h}%">${n}</div>`).join('')}</div>`).join('')}</div>`;

  const pesquisa = () => `<div class="pq"><p class="url mono">${t('pneu aro 29 · 10 unidades', '29-inch tyre · 10 units')}</p>${[
    ['Fornecedor A', 'Supplier A', 'R$ 890', '$178', 'entrega em 6 dias', 'ships in 6 days'], ['Fornecedor B', 'Supplier B', 'R$ 740', '$148', 'entrega em 2 dias', 'ships in 2 days'], ['Fornecedor C', 'Supplier C', 'R$ 960', '$192', 'entrega em 1 dia', 'ships in 1 day'],
  ].map(([n, ne, v, ve, e, ee], i) => `<div class="a rw ${i === 1 ? 'best' : ''}" style="--t:${0.5 + i * 1.1}"><span>${t(n!, ne!, 'b')}${t(e!, ee!, 'small')}</span>${t(v!, ve!, 'strong')}</div>`).join('')}</div>`;

  const make = (x: Tela, cls = '') => `<article class="tela k-${x.kind} ${cls}" data-path='${JSON.stringify(x.path)}'><header>${av(x.who)}<div><b>${x.name}</b>${t(x.pt, x.en)}</div><span class="st"><span class="s0">${tag('run', 'trabalhando', 'working')}</span><span class="s1">${tag('ok', 'pronto', 'done')}</span></span></header><div class="tb"><div class="tc">${x.body}</div>${cursor()}</div></article>`;

  const P = {
    texto: [[0, 80, 90], [0.4, 12, 34], [1.5, 70, 38], [2.6, 66, 52], [3.7, 78, 66], [4.8, 74, 80]],
    arte: [[0, 92, 88], [0.5, 40, 60], [1.6, 24, 22], [2.8, 52, 22], [3.8, 30, 88], [4.8, 84, 80]],
    chat: [[0, 60, 95], [1.4, 88, 50], [2.8, 20, 30], [4, 86, 78], [4.800, 60, 92]],
    planilha: [[0, 90, 10], [0.6, 70, 30], [1.4, 84, 44], [2.2, 84, 58], [3, 84, 72], [4.2, 88, 88]],
    agenda: [[0, 90, 90], [0.4, 14, 30], [1, 34, 44], [1.6, 52, 26], [2.4, 14, 72], [3.4, 54, 70], [4.3, 92, 78]],
    pesquisa: [[0, 90, 10], [0.6, 60, 36], [1.7, 66, 58], [2.8, 62, 80], [4, 84, 58]],
  };
  const T = {
    legenda: { kind: 'texto', who: 'leo', name: 'Léo', pt: 'Escrevendo a legenda', en: 'Writing the caption', path: P.texto, body: texto(['Legenda do post', 'Post caption'], [
      ['Sua bike está parada desde o mês passado?', 'Has your bike been sitting since last month?'], ['Sábado é dia de revisão completa: freios,', 'Saturday is full tune-up day: brakes,'], ['marchas e corrente por R$&nbsp;120.', 'gears and chain for $45.'], ['Das 9h às 13h, por ordem de chegada.', 'From 9 to 1, first come, first served.']]) },
    arte: { kind: 'arte', who: 'bia', name: 'Bia', pt: 'Montando a arte', en: 'Building the artwork', path: P.arte, body: arte() },
    precos: { kind: 'chat', who: 'nina', name: 'Nina', pt: 'Preparando respostas', en: 'Drafting replies', path: P.chat, body: chat([['Quanto é a revisão de sábado?', 'How much is the Saturday tune-up?', false], ['R$&nbsp;120, com freios, marchas e corrente.', '$45, with brakes, gears and chain.', true], ['Precisa marcar?', 'Do I need to book?', false], ['Não, é por ordem de chegada.', 'No, first come, first served.', true]]) },
    confirma: { kind: 'chat', who: 'nina', name: 'Nina', pt: 'Preparando os avisos', en: 'Drafting reminders', path: P.chat, body: chat([['Dá para levar a bike na terça?', 'Can I bring the bike on Tuesday?', false], ['Dá sim! Tenho terça às 10h.', 'Sure! I have Tuesday at 10.', true], ['Perfeito, pode marcar.', 'Perfect, book it.', false], ['Marcado. Aviso você na véspera.', 'Booked. I will remind you the day before.', true]]) },
    agenda: { kind: 'agenda', who: 'iris', name: 'Íris', pt: 'Encaixando a semana', en: 'Fitting the week', path: P.agenda, body: agenda() },
    contas: { kind: 'planilha', who: 'rui', name: 'Rui', pt: 'Conferindo pagamentos', en: 'Checking payments', path: P.planilha, body: planilha([['Cliente', 'Customer'], ['Valor', 'Amount'], ['Situação', 'Status']], [['Marcos', 'R$ 240|$80', 'pago|paid'], ['Paula', 'R$ 120|$45', 'pago|paid'], ['Davi', 'R$ 380|$130', 'a receber|due'], ['Lúcia', 'R$ 120|$45', 'pago|paid'], ['Rita', 'R$ 560|$190', 'a receber|due']]) },
    pesquisa: { kind: 'pesquisa', who: 'teo', name: 'Téo', pt: 'Comparando fornecedores', en: 'Comparing suppliers', path: P.pesquisa, body: pesquisa() },
    estoque: { kind: 'planilha', who: 'rui', name: 'Rui', pt: 'Conferindo o estoque', en: 'Checking stock', path: P.planilha, body: planilha([['Peça', 'Part'], ['Restam', 'Left'], ['Ação', 'Action']], [['Pneu aro 29|29" tyre', '2', 'comprar|buy'], ['Corrente|Chain', '14', 'ok'], ['Pastilha|Brake pad', '22', 'ok'], ['Câmara|Inner tube', '9', 'ok'], ['Cabo|Cable', '31', 'ok']]) },
    compra: { kind: 'texto', who: 'leo', name: 'Léo', pt: 'Redigindo o pedido', en: 'Drafting the order', path: P.texto, body: texto(['Pedido de compra', 'Purchase order'], [['Olá! Queremos comprar 10 pneus aro 29', 'Hello! We would like 10 29-inch tyres'], ['pelo valor cotado de R$&nbsp;740,', 'at the quoted price of $148,'], ['com entrega em 2 dias na loja.', 'delivered to the shop in 2 days.'], ['Podem confirmar o prazo?', 'Can you confirm the date?']]) },
  } satisfies Record<string, Tela>;
  return { T, make };
};

/** Fecha cada opção: seções reais abaixo e o seletor que só existe para comparar. */
export const casca = ({ t, p }: Kit, n: number) => ({
  topo: p.nav(n === 2 ? 'sig' : ''),
  desce: `<a class="desce" href="#faq">${t('Continue descendo', 'Keep going')}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v15M5.500 13l6.500 6.500 6.500-6.500"/></svg></a>`,
  pausa: `<button class="pausa" type="button" aria-pressed="false"><span class="p0">${t('Pausar', 'Pause')}</span><span class="p1">${t('Continuar', 'Resume')}</span></button>`,
  fim: `${p.faq}${p.wait('Coloque os agentes para trabalhar', 'Put the agents to work')}</main>${p.footer}
<nav class="comparar" aria-label="Comparar opções"><span>Opção</span>${['1-pedido', '2-computadores', '3-montagem'].map((f, i) => `<a href="abertura-${f}.html"${i + 1 === n ? ' aria-current="page"' : ''}>${i + 1}</a>`).join('')}</nav>`,
});

export const cssTelas = `
.tela { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; border-radius: 14px; background: var(--surface); color: var(--ink); }
.tela > header { display: flex; align-items: center; gap: 10px; padding: 10px 12px; min-width: 0; }
.tela > header .av { width: 34px; height: 34px; } .tela > header > div { min-width: 0; flex: 1; line-height: 1.2; font-size: 0.875rem; }
.tela > header > div > * { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .tela > header div > span { color: var(--muted); }
.st { display: grid; } .st > * { grid-area: 1 / 1; justify-self: end; transition: opacity 250ms, transform 350ms var(--out); } .st .s1, .fim .st .s0 { opacity: 0; transform: translateY(6px); } .fim .st .s1 { opacity: 1; transform: none; }
.tb { position: relative; flex: 1; min-height: 0; container-type: size; background: var(--sunk); overflow: hidden; }
.tc { position: absolute; inset: 0; font-size: max(9px, min(3.1cqw, 5.3cqh)); line-height: 1.3; }
.k-texto .tc, .k-chat .tc { font-size: max(9px, min(3.1cqw, 6.5cqh)); }
.a { opacity: 0; } .go .a { animation: poe 0.45s var(--out) calc(var(--t) * 1s) both; }
@keyframes poe { from { opacity: 0; transform: translateY(0.7em) scale(0.97); } to { opacity: 1; transform: none; } }
.doc { position: absolute; inset: 1.3em 2.200em 0; padding: 1.5em 1.8em; background: #fff; border-radius: 0.6em 0.6em 0 0; } .doc h4 { margin: 0 0 0.6em; font-size: 1.5em; letter-spacing: -0.02em; }
.doc .ln { width: fit-content; font-size: 1.22em; line-height: 1.75; white-space: nowrap; clip-path: inset(0 100% 0 0); } .go .ln { animation: escreve 1s steps(26) calc(var(--t) * 1s) both; } @keyframes escreve { to { clip-path: inset(0 0 0 0); } }
.art { position: absolute; inset: 0; display: grid; grid-template-columns: 1fr 7.500em; } .post2 { position: relative; align-self: center; justify-self: center; height: 17em; aspect-ratio: 4 / 5; background: #fff; overflow: hidden; color: var(--enamel); border-radius: 0.3em; }
.post2 .ph { position: absolute; inset: 0; background: url(asset:post.webp) 50% 100% / cover; } .post2 .tt { position: absolute; left: 0.45em; top: 0.4em; font-size: 2em; font-weight: 800; line-height: 0.92; letter-spacing: -0.05em; }
.post2 .sl { position: absolute; right: 0.7em; top: 0.8em; width: 3.7em; height: 3.7em; display: grid; place-items: center; border-radius: 50%; background: var(--enamel); color: var(--signal); font-weight: 800; font-size: 0.95em; rotate: 8deg; } .post2 .rd { position: absolute; inset: auto 0.9em 0.7em; display: flex; justify-content: space-between; font-size: 0.72em; font-weight: 700; }
.art ul { background: var(--surface); padding: 1em 0.7em; display: grid; gap: 0.4em; align-content: start; } .art li { background: var(--sunk); border-radius: 0.4em; padding: 0.35em 0.6em; font-weight: 600; }
.chat { position: absolute; inset: 0; display: grid; grid-template-columns: 9em 1fr; } .chat ul { background: var(--surface); padding: 0.7em; display: grid; gap: 0.3em; align-content: start; } .chat li { display: flex; align-items: center; gap: 0.5em; padding: 0.35em 0; font-weight: 600; } .chat li i { width: 1.9em; height: 1.9em; border-radius: 50%; background: var(--sunk-deep); display: grid; place-items: center; font-style: normal; font-size: 0.9em; } .chat li .ok { width: 0.7em; height: 0.7em; border-radius: 50%; background: var(--l2); margin-left: auto; }
.chat > div { display: flex; flex-direction: column; justify-content: center; gap: 0.65em; padding: 1em 1.2em; background: #e7efe9; } .chat .b { align-self: flex-start; max-width: 88%; padding: 0.5em 0.8em; background: #fff; border-radius: 0.8em 0.8em 0.8em 0.2em; } .chat .me { align-self: flex-end; background: #cdeed6; border-radius: 0.8em 0.8em 0.2em 0.8em; }
.pl { position: absolute; inset: 1.1em 1.3em auto; width: calc(100% - 2.6em); border-collapse: collapse; background: #fff; border-radius: 0.5em; overflow: hidden; } .pl th, .pl td { text-align: left; padding: 0 0.9em; height: 2.75em; border-bottom: 1px solid var(--line-soft); font-size: 1.08em; } .pl th { background: var(--surface); color: var(--muted); font-size: 0.95em; } .pl .pill > span { background: var(--ok-soft); color: var(--ok); font-weight: 700; border-radius: 9em; padding: 0.15em 0.8em; } .pl .pill:has([data-en="due"], [data-en="buy"]) > span { background: var(--warn-soft); color: var(--warn); }
.ag { position: absolute; inset: 0.9em 1em 0; display: grid; grid-template-columns: repeat(5, 1fr); gap: 0.4em; } .ag > div { position: relative; background: #fff; border-radius: 0.5em 0.5em 0 0; } .ag h5 { margin: 0; padding: 0.5em; font-size: 0.95em; color: var(--muted); text-align: center; } .ag > div { container-type: normal; } .ev { position: absolute; left: 0.3em; right: 0.3em; margin-top: 2em; border-radius: 0.4em; padding: 0.4em 0.5em; font-weight: 700; } .ev.c0 { background: #dfe8fa; color: #1a49b3; } .ev.c1 { background: var(--signal); color: var(--on-signal); } .ev.c2 { background: var(--ok-soft); color: var(--ok); }
.pq { position: absolute; inset: 1em 1.4em 0; } .pq .url { background: #fff; border-radius: 9em; padding: 0.45em 1.1em; font-size: 0.95em; margin-bottom: 0.8em; } .rw { display: flex; justify-content: space-between; align-items: center; background: #fff; border-radius: 0.6em; padding: 0.55em 1em; margin-bottom: 0.55em; border: 0.15em solid transparent; } .rw b, .rw small { display: block; } .rw small { color: var(--muted); font-size: 0.9em; } .rw strong { font-size: 1.35em; letter-spacing: -0.02em; } .rw.best { transition: border-color 0.3s, background-color 0.3s; } .fim .rw.best { border-color: var(--l2); background: var(--ok-soft); }
.cur { position: absolute; z-index: 3; left: 80%; top: 90%; pointer-events: none; } .cur svg { display: block; width: 22px; fill: var(--c, var(--ink)); stroke: #fff; stroke-width: 1.8; } .tela .cur { opacity: 0; transition: opacity 300ms; } .tela.go:not(.fim) .cur { opacity: 1; }
.cur b { position: absolute; left: 16px; top: 18px; padding: 2px 9px; border-radius: 3px 9px 9px 9px; background: var(--c, var(--ink)); color: var(--ci, #fff); font-size: 0.875rem; line-height: 1.4; white-space: nowrap; }
.desce { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; font-weight: 700; text-decoration: none; white-space: nowrap; } .desce svg { flex: none; width: 20px; animation: desce 1.8s ease-in-out infinite; } @keyframes desce { 50% { transform: translateY(5px); } }
.pausa { min-height: 44px; padding: 0 14px; border: 0; border-radius: 8px; background: none; color: inherit; font-weight: 700; cursor: pointer; } .pausa:hover { background: rgb(120 140 170 / 0.18); } .pausa .p1, .pausa[aria-pressed="true"] .p0 { display: none; } .pausa[aria-pressed="true"] .p1 { display: inline; }
.parado *, .parado { animation-play-state: paused !important; }
.comparar { position: fixed; z-index: 60; right: 16px; bottom: 16px; display: flex; align-items: center; gap: 4px; padding: 5px; border-radius: 12px; background: #111b28; color: #fff; font-weight: 700; font-size: 0.875rem; } .comparar span { padding: 0 8px; } .comparar a { width: 38px; height: 38px; display: grid; place-items: center; border-radius: 8px; text-decoration: none; } .comparar a:hover { background: #2c3a4d; } .comparar a[aria-current] { background: #fff; color: #111b28; }
.nav { position: absolute; }
@media (prefers-reduced-motion: reduce) { .a { opacity: 1; } .doc .ln { clip-path: none; } .tela .cur { display: none; } .pausa { display: none; } }
`;

/** Relógio pausável + `trabalha(tela)`: roda uma tela até o fim. */
export const jsTelas = `
let parado = false;
const heroi = $('.heroi');
let visivel = true;
new IntersectionObserver(([e]) => { visivel = e.isIntersecting; ritmo(); }).observe(heroi);
document.addEventListener('visibilitychange', () => ritmo());
const ativo = () => !parado && visivel && !document.hidden;
function ritmo() {
  heroi.classList.toggle('parado', !ativo());
  for (const a of heroi.getAnimations({ subtree: true })) if (!(a instanceof CSSAnimation) && !(a instanceof CSSTransition)) ativo() ? a.play() : a.pause();
}
$('.pausa')?.addEventListener('click', (e) => { parado = !parado; e.currentTarget.setAttribute('aria-pressed', String(parado)); ritmo(); });
// Espera em tempo de cena: não corre com a cena pausada, fora da tela ou em outra aba.
const espera = (ms, vivo = () => true) => new Promise((ok) => {
  let resta = reduced ? 0 : ms, antes = performance.now();
  const passo = (t) => { if (ativo()) resta -= Math.min(100, t - antes); antes = t; if (!vivo()) return; resta <= 0 ? ok() : requestAnimationFrame(passo); };
  requestAnimationFrame(passo);
});
const move = (el, quadros, ms) => { if (reduced) return; const a = el.animate(quadros, { duration: ms, easing: 'linear', fill: 'both' }); if (!ativo()) a.pause(); return a; };
async function trabalha(el, vivo) {
  el.classList.remove('go', 'fim');
  void el.offsetWidth;
  el.classList.add('go');
  const c = $('.cur', el), ps = JSON.parse(el.dataset.path), T = 5;
  c.getAnimations().forEach((a) => a instanceof CSSTransition || a.cancel());
  move(c, ps.map(([t, x, y]) => ({ offset: t / T, left: x + '%', top: y + '%', easing: 'cubic-bezier(0.3, 0, 0.1, 1)' })).concat({ offset: 1, left: ps.at(-1)[1] + '%', top: ps.at(-1)[2] + '%' }), T * 1000);
  await espera(T * 1000 + 100, vivo);
  el.classList.add('fim');
}
`;
