/* Um único laço rAF para a página. Cada palco lê o próprio progresso e escreve estilos direto. */
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const range = (v, a, b) => clamp((v - a) / (b - a));
const smooth = (t) => t * t * (3 - 2 * t);
const easeOut = (t) => 1 - (1 - t) ** 3;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const subs = [];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lenis = !reduced && window.Lenis ? new Lenis({ lerp: 0.09, wheelMultiplier: 0.9 }) : null;

function drive(el, render) {
  let last = -1;
  let size = '';
  subs.push(() => {
    const r = el.getBoundingClientRect();
    const vh = innerHeight;
    if (r.bottom < 0 || r.top > vh) return;
    const p = clamp(-r.top / Math.max(1, r.height - vh));
    const s = `${innerWidth}x${vh}${lang}`;
    if (Math.abs(p - last) < 0.00005 && s === size) return;
    last = p;
    size = s;
    render(p);
  });
}
/** Mostra só o item ativo de um grupo; troca apenas quando o índice muda. */
function stepper(items, on = 'on') {
  let cur = -1;
  return (i) => {
    if (i === cur) return;
    cur = i;
    items.forEach((el, n) => {
      el.classList.toggle(on, n === i);
      el.setAttribute('aria-hidden', String(n !== i));
    });
  };
}
requestAnimationFrame(function loop(t) {
  lenis?.raf(t);
  for (const f of subs) f(t);
  requestAnimationFrame(loop);
});

const io = new IntersectionObserver(
  (es) => {
    for (const e of es) if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); }
  },
  { rootMargin: '0px 0px -8% 0px' },
);
for (const el of $$('[data-r]')) io.observe(el);

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#"]');
  const to = a && $(a.getAttribute('href'));
  if (!to || !lenis) return;
  e.preventDefault();
  lenis.scrollTo(to, { duration: 1.4 });
});

/* PT-BR no HTML, EN-US em data-en. */
let lang = 'pt';
function setLang(next) {
  lang = next;
  for (const el of $$('[data-en]')) {
    el.dataset.pt ??= el.innerHTML;
    el.innerHTML = lang === 'en' ? el.dataset.en : el.dataset.pt;
  }
  document.documentElement.lang = lang === 'en' ? 'en-US' : 'pt-BR';
  const b = $('.lang');
  b.textContent = lang === 'en' ? 'PT' : 'EN';
  b.setAttribute('aria-label', lang === 'en' ? 'Ver em português' : 'Read in English');
}
$('.lang').addEventListener('click', () => setLang(lang === 'en' ? 'pt' : 'en'));
setLang(new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'pt');
