// GUI-23: conta quantos itens de uma lista longa animam ao montar, com o CSS real (happy-dom).
// Uso (cwd apps/web): bun scripts/measure-motion.ts [N]

import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';

const root = `${import.meta.dir}/../../..`;
const css = [
  'packages/ui/src/styles/tokens.css',
  'apps/web/src/shell.css',
  'apps/web/src/pages.css',
]
  .map((f) => readFileSync(`${root}/${f}`, 'utf8'))
  .join('\n');
const w = new Window();
const d = w.document;
d.head.innerHTML = `<style>${css}</style>`;
const N = Number(process.argv[2] ?? 500);
const msgs = Array.from(
  { length: N },
  () => '<div class="ay-msg">m</div>',
).join('');
const tks = Array.from(
  { length: N },
  () => '<button class="ay-tk">t</button>',
).join('');
d.body.innerHTML = `<div class="ay-col">${msgs}</div><div class="ay-colm-b">${tks}</div>`;
const count = (sel: string) =>
  [...d.querySelectorAll(sel)].filter((el) => {
    const a =
      w.getComputedStyle(el).animationName || w.getComputedStyle(el).animation;
    return a && a !== 'none' && !a.startsWith('none');
  }).length;
console.log(
  JSON.stringify({
    N,
    messagesAnimating: count('.ay-msg'),
    taskCardsAnimating: count('.ay-tk'),
  }),
);
