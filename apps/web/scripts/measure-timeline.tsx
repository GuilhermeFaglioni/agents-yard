// GUI-25: mede a linha do tempo numa run longa (happy-dom): quantos passos ficam no DOM, quantos animam
// e quanto custa o render de cada passo novo. Uso (cwd apps/web): bun scripts/measure-timeline.tsx [N]

import { GlobalRegistrator } from '@happy-dom/global-registrator';

GlobalRegistrator.register({ url: 'http://localhost/' });

const { createElement: h } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { I18nextProvider } = await import('react-i18next');
const { default: i18n } = await import('../src/i18n');
const { RunTimeline } = await import('../src/components/RunTimeline');
type Item = import('../src/chat/timeline').TimelineItem;

const N = Number(process.argv[2] ?? 500);
const item = (n: number): Item => ({
  key: `step:${n}`,
  kind: 'command',
  command: `echo ${n}`,
  ok: n % 7 !== 0,
  result: `${n}`,
});
const items = (n: number) => Array.from({ length: n }, (_, i) => item(i + 1));

const el = document.createElement('div');
document.body.append(el);
const root = createRoot(el);
const draw = (list: Item[]) =>
  flushSync(() =>
    root.render(
      h(I18nextProvider, { i18n }, h(RunTimeline, { items: list, live: true })),
    ),
  );

let t0 = performance.now();
draw(items(N));
const mountMs = performance.now() - t0;
const rowsAtMount = el.querySelectorAll('.ay-tl-item').length;
const animatingAtMount = el.querySelectorAll('.entering').length;

// streaming: mais 50 passos, um por vez
const perStep: number[] = [];
for (let n = N + 1; n <= N + 50; n++) {
  t0 = performance.now();
  draw(items(n));
  perStep.push(performance.now() - t0);
}
perStep.sort((a, b) => a - b);
console.log(
  JSON.stringify({
    N,
    rowsAtMount,
    animatingAtMount,
    rowsAfterStreaming: el.querySelectorAll('.ay-tl-item').length,
    animatingAfterStreaming: el.querySelectorAll('.entering').length,
    mountMs: Math.round(mountMs),
    stepMsMedian: Number(perStep[25]?.toFixed(2)),
    stepMsP95: Number(perStep[47]?.toFixed(2)),
  }),
);
root.unmount();
process.exit(0);
