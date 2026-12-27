/** Percorre a landing como um visitante, clica no que é clicável e fotografa: `node conferir-landing.mjs <url> <pasta existente> [en] [reduced] [safari]`. */
import { execFileSync } from 'node:child_process';
import { chromium, webkit } from '@playwright/test';

const [url, out, ...opt] = process.argv.slice(2);
const rd = opt.includes('reduced');
const safari = opt.includes('safari'); // exige `npx playwright install webkit`
const b = await (safari ? webkit.launch() : chromium.launch({ channel: 'chrome' }));
await Promise.all([['desk', 1440, 900], ['note', 1280, 720], ['fone', 390, 844]].map(async ([n, width, height]) => {
  const p = await b.newPage({ viewport: { width, height }, ...(n === 'fone' ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}), reducedMotion: rd ? 'reduce' : 'no-preference' });
  const errs = [], id = n + opt.join('');
  let k = 0;
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  const foto = () => p.screenshot({ path: `${out}/${id}-${String(k++).padStart(2, '0')}.png` });
  const pausa = (ms) => p.waitForTimeout(rd ? 250 : ms);
  const ate = async (sel, bloco = 'start') => { await p.evaluate(([s, bl]) => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); const y = scrollY + r.top - (bl === 'start' ? 0 : (innerHeight - r.height) / 2); window.eval('lenis')?.scrollTo(y, { immediate: true, force: true }); scrollTo(0, y); }, [sel, bloco]); };
  const passo = async (nome, f) => { try { await f(); } catch (e) { errs.push(`${nome}: ${e.message.split('\n')[0]}`); } };
  await p.goto(url + (opt.includes('en') ? '?lang=en' : ''));
  for (const ms of [1500, 1500, 1700, 2000]) { await pausa(ms); await foto(); }
  await passo('aprovar', async () => { await p.waitForSelector('.vis .sim', { timeout: 15000 }); await pausa(900); await foto(); await p.click('.vis .sim'); await pausa(500); await foto(); });
  await passo('sobra', async () => { await ate('.pilha', 'meio'); await pausa(3800); await foto(); await p.waitForSelector('.fica.feita', { timeout: 12000 }); await pausa(700); await foto(); });
  await passo('computadores', async () => { await ate('#computadores'); await pausa(3500); await foto(); await ate('.parede', 'meio'); await pausa(700); await p.click('.foco .ctl'); await pausa(300); await foto(); await p.click('.meu .ctl'); });
  await passo('controle', async () => { await ate('#controle'); await pausa(2400); await foto(); await ate('.rk:nth-child(3)', 'meio'); await p.click('.rk:nth-child(2) .s'); await p.click('.rk:nth-child(3) .n'); await pausa(600); await foto(); await ate('.fins', 'meio'); await pausa(700); await foto(); });
  await passo('virada', async () => { await ate('.virada', 'meio'); await pausa(1700); await foto(); await pausa(3200); await foto(); });
  await passo('caso', async () => { await ate('.caso'); await pausa(1000); await foto(); await ate('.insta', 'meio'); await pausa(1200); await foto(); await ate('.zap', 'meio'); await pausa(4200); await foto(); });
  await passo('equipe', async () => { await ate('#equipe'); await pausa(900); await foto(); await p.click('.dores [data-w="rui"]'); await p.click('.dores [data-w="teo"]'); await pausa(700); await foto(); });
  await passo('instalar', async () => { await ate('#faq'); await pausa(500); await foto(); await ate('#instalar'); await pausa(700); await foto(); await p.click('.copia'); await pausa(200); await foto(); await ate('footer', 'meio'); await pausa(400); await foto(); });
  const lado = await p.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1) && !e.closest('.virada, .fios, .tinta, .mph, .cur, .cur *, .tela'); }).map((e) => e.className || e.tagName).slice(0, 6));
  const cols = n === 'fone' ? 8 : 4;
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', `${out}/${id}-%02d.png`, '-vf', `scale=${n === 'fone' ? 230 : 640}:-1,tile=${cols}x${Math.ceil(k / cols)}:padding=6`, '-frames:v', '1', `${out}/${id}.png`]);
  console.log(id, 'fotos', k, 'erros', errs, 'vazamentos', lado);
}));
await b.close();
