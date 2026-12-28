/** Gera as variações da landing em arquivos únicos: `bun design/landing/build.ts` (na raiz do repositório). */
import { existsSync, readdirSync } from 'node:fs';
import { cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { AvatarConfig } from '../../packages/ui/src/avatar/config';
import { AgentAvatar } from '../../packages/ui/src/avatar/AgentAvatar';

const here = import.meta.dir;
const root = join(here, '../..');
const ui = join(root, 'packages/ui');
const { createElement } = await import(Bun.resolveSync('react', ui));
const { renderToStaticMarkup } = await import(
  Bun.resolveSync('react-dom/server', ui)
);
const src = (f: string) => Bun.file(join(here, 'src', f)).text();
const b64 = async (f: string) =>
  Buffer.from(await Bun.file(f).arrayBuffer()).toString('base64');

/** Texto nos dois idiomas: PT-BR no HTML, EN-US em data-en. */
const t = (pt: string, en: string, tag = 'span', attrs = '') =>
  `<${tag} ${attrs} data-en="${en.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">${pt}</${tag}>`;

const base: AvatarConfig = {
  skin: 1, hair: 'curto', hairC: 1, eyes: 'pontos', facial: 'nenhum',
  glasses: 'nenhum', head: 'nenhum', outfit: 'camiseta', outC: 1, bg: 1, badge: 1,
};
const cast: Record<string, Partial<AvatarConfig>> = {
  yardie: { hair: 'topete', hairC: 2, bg: 2, outC: 1 },
  nina: { skin: 4, hair: 'coque', hairC: 0, eyes: 'cilios', head: 'fone', outfit: 'gola', outC: 4, bg: 5 },
  leo: { skin: 5, hair: 'raspado', hairC: 0, outfit: 'moletom', outC: 3, bg: 3 },
  bia: { skin: 2, hair: 'longo', hairC: 5, eyes: 'grandes', glasses: 'redondo', outfit: 'colete', outC: 5, bg: 0 },
  iris: { skin: 3, hair: 'cacheado', hairC: 1, eyes: 'cilios', outfit: 'gola', outC: 2, bg: 4 },
  rui: { skin: 1, hair: 'curto', hairC: 4, facial: 'barba', glasses: 'redondo', outfit: 'blazer', outC: 4, bg: 1 },
  teo: { skin: 5, hair: 'curto', hairC: 0, glasses: 'quadrado', outfit: 'moletom', outC: 0, bg: 2 },
};
const uri = (id: string, state = 'idle') => {
  const html: string = renderToStaticMarkup(
    createElement(AgentAvatar, {
      config: { ...base, ...cast[id] }, seed: id, state: state as 'idle', size: 120, label: id,
    }),
  );
  const svg = html.match(/<svg[\s\S]*<\/svg>/)?.[0];
  if (!svg) throw new Error(`Avatar sem SVG: ${id}`);
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
};
const av = (id: string, state?: string, cls = 'av') =>
  `<img class="${cls}" src="${uri(id, state)}" alt="" width="120" height="120">`;

/** Avatar em SVG inline: pisca e respira. Os ids de recorte ficam únicos por uso. */
let vivos = 0;
const live = (id: string, delay = 0) => {
  const n = `v${vivos++}`;
  return Buffer.from(uri(id).split(',')[1] as string, 'base64').toString()
    .replaceAll(/ay-clip-[\w:«»-]+/g, (m) => `${m}-${n}`)
    .replace('<svg ', `<svg style="--d:${delay}" aria-hidden="true" `).replace(/ role="img" aria-label="[^"]*"/, '');
};

const check =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="m8 12.4 2.7 2.7L16 9.6"/></svg>';
const alertI =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 2.5 20h19L12 3.5ZM12 10v4.5M12 17.4v.1"/></svg>';
const tag = (kind: string, pt: string, en: string) =>
  `<span class="tag ${kind}">${kind === 'ok' ? check : kind === 'run' ? '' : alertI}${t(pt, en)}</span>`;

const msg = (who: string, name: string, time: string, pt: string, en: string, extra = '') =>
  `<div class="msg">${who === 'ana' ? '<span class="person" aria-hidden="true">A</span>' : av(who)}<div><b>${name}</b><time class="mono">${time}</time>${t(pt, en, 'p')}${extra}</div></div>`;

const p = {
nav: (cls = '') => `<header class="nav"><a class="brand" href="#top"><img src="asset:logo.png" alt="" width="40" height="40"><span>Agents Yard</span><em>Alpha</em></a><button class="lang" type="button">EN</button><a class="btn sm ${cls}" href="#instalar">${t('Instalar o alpha', 'Install the alpha')}</a></header>`,
  faq: `<section class="sec" id="faq"><div class="in faq">${t('Perguntas sobre o alpha', 'Questions about the alpha', 'h2')}<div>${[
    ['O que quer dizer alpha?', 'What does alpha mean?',
      'É uma versão de teste. Já dá para usar, mas ela tem falhas, as telas vão mudar e uma atualização pode quebrar alguma coisa. Comece com tarefas que você consegue conferir e mantenha cópia do que importa.',
      'It is a test version. You can use it today, but it has bugs, screens will change and an update may break something. Start with tasks you can check and keep a copy of anything important.'],
    ['O que preciso ter?', 'What do I need?',
      'Um Mac, Linux ou Windows com WSL, o Docker e o Claude Code com uma conta do Claude. O computador precisa ficar ligado para os agentes trabalharem. O instalador ainda foi pouco testado no Windows.',
      'A Mac, Linux, or Windows with WSL, plus Docker and Claude Code with a Claude account. The computer has to stay on for the agents to work. The installer has had little testing on Windows so far.'],
    ['Preciso saber programar?', 'Do I need to know how to code?',
      'Para pedir, acompanhar e aprovar, não. A instalação usa o terminal. O Claude Code faz os passos com você, mas ajuda ter alguma prática com computador.',
      'Not to ask, follow along or approve. Installing it uses the terminal. Claude Code takes you through the steps, but it helps to be comfortable with computers.'],
    ['Os agentes fazem algo sem eu saber?', 'Can agents act without me knowing?',
      'Eles trabalham sozinhos no que é rotina. Antes de uma ação sensível, a regra é parar e pedir sua aprovação, com o motivo e o risco. Se você puser uma conversa do WhatsApp no automático, eles respondem sem perguntar. No começo, acompanhe de perto.',
      'They handle routine work on their own. Before a sensitive action, the rule is to stop and ask for your approval, with the reason and the risk. If you set a WhatsApp conversation to automatic, they reply without asking. Keep a close eye on them at first.'],
    ['O que ele ainda não faz?', 'What can it not do yet?',
      'Não há versão na nuvem nem aplicativo nas lojas: tudo roda no seu computador, pelo navegador. Também não há integração com Instagram nem com bancos. O agente prepara o post e a cobrança, e você publica e recebe.',
      'There is no cloud version and no app store app: it all runs on your computer, in the browser. There is no Instagram or bank integration either. The agent prepares the post and the payment reminder, and you publish and collect.'],
    ['A conexão com o WhatsApp é oficial?', 'Is the WhatsApp connection official?',
      'Não. Ele entra como um aparelho conectado ao seu número, por um programa independente, sem ligação com a Meta. O WhatsApp pode restringir números usados assim, então prefira testar com um que não seja o principal.',
      'No. It joins as a device linked to your number, through independent software with no ties to Meta. WhatsApp may restrict numbers used this way, so test with one that is not your main number.'],
    ['E quando um agente não consegue terminar?', 'What if an agent cannot finish?',
      'A tarefa deve aparecer como impedida, com o motivo e o que falta para continuar. Se um agente parar sem explicar, é uma falha que queremos corrigir.',
      'The task should show up as blocked, with the reason and what it needs to continue. If an agent stops without explaining, that is a bug we want to fix.'],
    ['Onde ficam os meus dados?', 'Where does my data live?',
      'No computador onde você instalou. Para trabalhar, os agentes usam um modelo de IA externo, que recebe o que for necessário para cada tarefa. Os serviços que você conectar também recebem o que os agentes enviarem a eles.',
      'On the computer where you installed it. To work, agents use an external AI model, which receives what each task requires. Services you connect also receive whatever the agents send them.'],
    ['Quanto custa?', 'How much does it cost?',
      'O alpha é gratuito. Os agentes usam a sua conta do Claude, por assinatura ou chave de API, e esse custo é seu. Dá para ligar também a assinatura do ChatGPT, ainda em teste. O preço das próximas versões ainda não foi definido.',
      'The alpha is free. Agents use your own Claude account, by subscription or API key, and you pay for that. You can also connect a ChatGPT subscription, which is still being tested. Pricing for later versions is not set yet.'],
  ].map(([q, qe, a, ae]) => `<details>${t(q, qe, 'summary')}${t(a, ae, 'p')}</details>`).join('')}</div></div></section>`,
  footer: `<footer><div class="in"><span>Agents Yard · Alpha</span>${t('Pessoas e agentes no mesmo lugar.', 'People and agents in one place.')}</div></footer>`,
};

const fonts = [
  ['Atkinson Hyperlegible Next', '200 800', join(root, 'apps/web/public/fonts/atkinson-hyperlegible-next-latin.woff2')],
  ['Geist Mono', '500', join(ui, 'node_modules/@fontsource/geist-mono/files/geist-mono-latin-500-normal.woff2')],
];
const face = (
  await Promise.all(fonts.map(async ([n, w, f]) =>
    `@font-face{font-family:"${n}";font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${await b64(f)}) format("woff2")}`))
).join('\n');

const icone = await b64(join(root, 'apps/web/public/favicon.png'));

export const kit = { t, av, live, uri, msg, tag, check, alertI, p };
export type Kit = typeof kit;

const [css, engine, lenis] = await Promise.all([src('base.css'), src('engine.js'), src('lenis.min.js')]);
for (const f of readdirSync(join(here, 'src')).filter((x) => /^(variacao-.*|abertura-.*|landing)\.ts$/.test(x))) {
  const v = (await import(join(here, 'src', f))).default(kit);
  let { body, style } = v;
  const cru = { body, style };
  for (const [, name] of [...(body + style).matchAll(/asset:([\w.-]+)/g)]) {
    const file = join(here, 'assets', name);
    if (!existsSync(file)) { console.warn(`falta ${name}`); continue; }
    const data = `data:image/${name.split('.').pop()};base64,${await b64(file)}`;
    body = body.replaceAll(`asset:${name}`, data);
    style = style.replaceAll(`asset:${name}`, data);
  }
  const pagina = (body: string, style: string) => `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${v.title}</title>
<link rel="icon" type="image/png" href="data:image/png;base64,${icone}">
<meta name="description" content="Uma equipe de agentes de IA no seu computador. Versão alpha, gratuita.">
<meta property="og:title" content="${v.title}">
<meta property="og:description" content="Você pede uma vez. Uma equipe de agentes de IA divide, faz e chama você para decidir. Versão alpha, gratuita.">
<meta property="og:type" content="website">
<script>document.documentElement.classList.add('js')</script>
<style>
${face}
${css}
${style}
</style>
</head>
<body id="top">
${body}
<script>${lenis}</script>
<script>
${engine}
${v.script}
</script>
</body>
</html>
`;
  const html = pagina(body, style);
  const out = f.replace(/\.ts$/, '.html');
  await Bun.write(join(here, out), html);
  console.log(out, `${Math.round(html.length / 1024)} KB`);
  if (f !== 'landing.ts') continue;
  // Pasta publicada: HTML leve e só as imagens usadas, em arquivos separados.
  const site = join(here, 'site');
  await rm(site, { recursive: true, force: true });
  const nomes = new Set([...(cru.body + cru.style).matchAll(/asset:([\w.-]+)/g)].map((m) => m[1] as string));
  for (const n of nomes) await cp(join(here, 'assets', n), join(site, 'assets', n));
  const leve = (s: string) => s.replace(/asset:([\w.-]+)/g, 'assets/$1');
  await Bun.write(join(site, 'index.html'), pagina(leve(cru.body), leve(cru.style)));
  console.log('site/index.html', `${Math.round(Bun.file(join(site, 'index.html')).size / 1024)} KB`, [...nomes].join(' '));
}
