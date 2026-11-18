import type { ReactNode } from 'react';
import { type AgentState, COVERS, type EffectiveConfig } from './layers';

const SKIN = [
  ['#f6d6b8', '#e2b794'],
  ['#efc39b', '#d6a37a'],
  ['#d9a37a', '#bd855c'],
  ['#b9825a', '#9b6743'],
  ['#8d5a3b', '#734628'],
  ['#5f3d28', '#4a2e1d'],
] as const;
const HAIRC = [
  '#1c1511',
  '#4a2c1b',
  '#8a5a2b',
  '#d6a243',
  '#d9d4c8',
  '#c4533a',
  '#3f78b5',
  '#8e5bd0',
  '#e0709c',
  '#2f8f82',
];
const OUTC = [
  '#d38b6c',
  '#7fb08f',
  '#6b9bd8',
  '#9b8cff',
  '#e0b04f',
  '#d97aa0',
  '#4a4f55',
  '#efe7d8',
];
const BGH = [190, 215, 330, 265, 150, 35, 0, 95];
/** Paletas do avatar (as mesmas que o desenho usa): o builder mostra amostras de cor a partir delas. */
export const AVATAR_PALETTE = {
  skin: SKIN.map(([base]) => base),
  hair: HAIRC,
  outfit: OUTC,
  /** Matiz (graus) do fundo; o desenho aplica `hsl(<matiz> 34% 40%)`. */
  bg: BGH,
} as const;
const INK = '#241a14';

function shade(hex: string, f: number): string {
  const n = [1, 3, 5].map((i) =>
    Math.max(
      0,
      Math.min(255, Math.round(Number.parseInt(hex.slice(i, i + 2), 16) * f)),
    ),
  );
  return `#${n.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export type DrawCtx = {
  c: EffectiveConfig;
  state: AgentState;
  clipId: string;
  dy?: number | undefined;
};

const STATE_BG: Partial<Record<AgentState, string>> = {
  running: 'var(--ay-avatar-bg-run)',
  waiting: 'var(--ay-avatar-bg-wait)',
  done: 'var(--ay-avatar-bg-done)',
  blocked: 'var(--ay-avatar-bg-fail)',
  paused: 'var(--ay-avatar-bg-sleep)',
};

function colors(c: EffectiveConfig) {
  const hc = HAIRC[c.hairC] as string;
  const oc = OUTC[c.outC] as string;
  return {
    sk: SKIN[c.skin] as readonly [string, string],
    hc,
    hs: shade(hc, 0.7),
    oc,
    os: shade(oc, 0.8),
    hat: OUTC[(c.outC + 3) % 8] as string,
  };
}

const stroke = (w: number) => ({
  strokeWidth: w,
  fill: 'none',
  strokeLinecap: 'round' as const,
});

function body({ c, clipId }: DrawCtx): ReactNode {
  const { sk, oc, os } = colors(c);
  return (
    <>
      <rect x="51" y="76" width="18" height="22" rx="6" fill={sk[1]} />
      <clipPath id={clipId}>
        <path d="M14 124C14 100 34 91 60 91C86 91 106 100 106 124Z" />
      </clipPath>
      <path d="M14 124C14 100 34 91 60 91C86 91 106 100 106 124Z" fill={oc} />
      <g clipPath={`url(#${clipId})`}>
        <rect
          x="14"
          y="108"
          width="92"
          height="20"
          fill={os}
          fillOpacity=".5"
        />
      </g>
      {c.outfit === 'moletom' && (
        <>
          <path d="M38 94C42 84 78 84 82 94C76 100 44 100 38 94Z" fill={os} />
          <path d="M50 92L60 106L70 92Z" fill={sk[1]} />
          <path d="M54 98V112M66 98V112" stroke="#efe7d8" {...stroke(2.4)} />
        </>
      )}
      {c.outfit === 'blazer' && (
        <>
          <path d="M46 91L60 112L74 91Z" fill="#f4eee3" />
          <path
            d="M40 92L56 116L46 124L28 124Z M80 92L64 116L74 124L92 124Z"
            fill={os}
          />
          <path d="M58 98H62L64 118L60 123L56 118Z" fill="#b9523c" />
        </>
      )}
      {c.outfit === 'gola' && (
        <>
          <path d="M46 86C46 98 74 98 74 86L72 78H48Z" fill={oc} />
          <path
            d="M46 90C52 96 68 96 74 90"
            stroke={os}
            strokeWidth="2"
            fill="none"
          />
        </>
      )}
      {c.outfit === 'colete' && (
        <>
          <path
            d="M40 92L60 112L80 92L96 100L98 124H22L24 100Z"
            fill="#f4eee3"
          />
          <path
            d="M24 100L40 92L52 124H22Z M96 100L80 92L68 124H98Z"
            fill={oc}
          />
          <path d="M50 92L60 104L70 92Z" fill={sk[1]} />
        </>
      )}
      {c.outfit === 'camiseta' && (
        <path d="M48 91C52 102 68 102 72 91Z" fill={sk[1]} />
      )}
    </>
  );
}

const hairCap = (hc: string, hs: string) => (
  <>
    <path
      d="M37 58C31 32 46 16 60 16C76 16 90 32 83 58C80 44 72 35 60 35C48 35 40 44 37 58Z"
      fill={hc}
    />
    <path
      d="M42 40C48 30 62 28 74 34C66 32 52 34 44 46Z"
      fill={hs}
      fillOpacity=".6"
    />
  </>
);

/** Desenho de cada camada, por id. Retorna null para ids sem desenho (indicadores). */
export function drawLayer(id: string, ctx: DrawCtx): ReactNode {
  const { c, state } = ctx;
  const { sk, hc, hs, oc, hat } = colors(c);
  switch (id) {
    case 'bg':
      return (
        <>
          <rect
            width="120"
            height="120"
            style={{
              fill: STATE_BG[state] ?? `hsl(${BGH[c.bg]} 34% 40%)`,
            }}
          />
          <circle cx="60" cy="50" r="46" fill="#fff" fillOpacity=".08" />
        </>
      );
    case 'stars':
      return (
        <g fill="#fff6c2">
          <circle cx="16" cy="18" r="1.6" />
          <circle cx="104" cy="36" r="1.3" />
          <circle cx="24" cy="46" r="1.1" />
        </g>
      );
    case 'hair-back':
      return c.hair === 'longo' ? (
        <path d="M34 54C30 14 90 14 86 54L92 112L28 112Z" fill={hc} />
      ) : (
        <g fill={hc}>
          {/* Cachos grandes da coroa ficam atrás da cabeça e somem sob chapéu (§8.1). */}
          {!COVERS.has(c.head) && (
            <>
              <circle cx="42" cy="36" r="15" />
              <circle cx="60" cy="26" r="17" />
              <circle cx="78" cy="36" r="15" />
            </>
          )}
          <circle cx="34" cy="54" r="11" />
          <circle cx="86" cy="54" r="11" />
        </g>
      );
    case 'body':
      return body(ctx);
    case 'pajama':
      return (
        <g clipPath={`url(#${ctx.clipId})`} fill="#fff" fillOpacity=".28">
          <rect x="14" y="98" width="92" height="4" />
          <rect x="14" y="108" width="92" height="4" />
          <rect x="14" y="118" width="92" height="4" />
        </g>
      );
    case 'badge':
      return (
        <>
          <rect x="74" y="104" width="12" height="14" rx="2" fill="#f7f1e6" />
          <rect x="74" y="104" width="12" height="4" rx="2" fill="#d38b6c" />
          <rect
            x="77"
            y="111"
            width="6"
            height="2"
            fill={INK}
            fillOpacity=".6"
          />
        </>
      );
    case 'medal':
      return (
        <>
          <path
            d="M54 94L58 106M66 94L62 106"
            stroke="#d38b6c"
            strokeWidth="4"
          />
          <circle cx="60" cy="110" r="6.5" fill="#e0b04f" />
          <circle cx="60" cy="110" r="3.2" fill="#fff3b8" />
        </>
      );
    case 'notebook':
      return (
        <>
          <rect x="22" y="98" width="76" height="28" rx="5" fill="#9aa2ab" />
          <rect x="22" y="98" width="76" height="4" rx="2" fill="#c3c9d0" />
          <circle cx="60" cy="112" r="4.5" fill="#d38b6c" />
          <g className="ay-vty1">
            <circle cx="18" cy="106" r="6" fill={sk[0]} />
          </g>
          <g className="ay-vty2">
            <circle cx="102" cy="106" r="6" fill={sk[0]} />
          </g>
        </>
      );
    case 'face':
      return (
        <>
          <circle cx="39" cy="57" r="5.5" fill={sk[0]} />
          <circle cx="81" cy="57" r="5.5" fill={sk[0]} />
          <path
            d="M39 52C39 34 48 26 60 26C72 26 81 34 81 52C81 68 72 84 60 84C48 84 39 68 39 52Z"
            fill={sk[0]}
          />
          <path
            d="M78 40C80 50 80 60 74 74C70 80 66 83 60 84C70 82 79 68 81 52C81 47 80 43 78 40Z"
            fill={sk[1]}
            fillOpacity=".7"
          />
          <ellipse
            cx="46"
            cy="66"
            rx="5"
            ry="3.2"
            fill="#e88b80"
            fillOpacity=".38"
          />
          <ellipse
            cx="74"
            cy="66"
            rx="5"
            ry="3.2"
            fill="#e88b80"
            fillOpacity=".38"
          />
        </>
      );
    case 'nose':
      return <path d="M60 58Q58 64 61 65" stroke={sk[1]} {...stroke(2)} />;
    case 'eyes':
      return eyes(ctx);
    case 'beard':
      return (
        <>
          <path
            d="M39 52C39 68 48 84 60 84C72 84 81 68 81 52C81 58 78 62 72 64C68 65.5 64 64.5 60 65.5C56 64.5 52 65.5 48 64C42 62 39 58 39 52Z"
            fill={hc}
            stroke={hc}
            strokeWidth=".6"
            strokeLinejoin="round"
          />
          <path
            d="M48 64C52 62.5 56 63.5 60 64.5C64 63.5 68 62.5 72 64"
            stroke={hs}
            strokeWidth="1.2"
            fill="none"
            strokeLinecap="round"
            strokeOpacity=".6"
          />
        </>
      );
    case 'mustache':
      return (
        <path
          d="M49 66.5Q54 61 60 64.8Q66 61 71 66.5Q66 68 60 66.4Q54 68 49 66.5Z"
          fill={hc}
        />
      );
    case 'mouth':
      return <g transform={`translate(0 ${ctx.dy ?? 0})`}>{mouth(ctx)}</g>;
    case 'hair-sides':
      return (
        <g fill={hc}>
          <path d="M37 58C35 46 36 40 40 36L41 50C41 54 40 56 37 58Z" />
          <path d="M83 58C85 46 84 40 80 36L79 50C79 54 80 56 83 58Z" />
        </g>
      );
    case 'hair-top':
      return hairTop(ctx);
    case 'glasses':
      return glasses(c.glasses);
    case 'head-bone':
      return (
        <>
          <path d="M35 40C34 12 86 12 85 40Z" fill={hat} />
          <path
            d="M45 20C52 15 66 15 74 20"
            stroke="#fff"
            strokeOpacity=".2"
            {...stroke(3)}
          />
          <path
            d="M28 38Q60 32 92 38L93 43Q60 37.5 27 43Z"
            fill={shade(hat, 0.7)}
          />
        </>
      );
    case 'head-gorro':
      return (
        <>
          <path d="M35 42C33 2 87 2 85 42Z" fill={hat} />
          <path
            d="M46 12V36M60 8V34M74 12V36"
            stroke={shade(hat, 0.82)}
            strokeWidth="2"
          />
          <rect
            x="33"
            y="31"
            width="54"
            height="10"
            rx="5"
            fill={shade(hat, 0.72)}
          />
          <circle cx="60" cy="7" r="6" fill={shade(hat, 0.72)} />
        </>
      );
    case 'head-laco':
      return (
        <>
          <path d="M72 22L84 14V30Z M72 22L60 14V30Z" fill={hat} />
          <circle cx="72" cy="22" r="3.4" fill={shade(hat, 0.7)} />
        </>
      );
    case 'head-fone':
      return (
        <>
          <path
            d="M38 56C36 22 84 22 82 56"
            stroke="#2b2f35"
            {...stroke(4.2)}
          />
          <rect x="32" y="50" width="9" height="17" rx="4" fill={hat} />
          <rect x="79" y="50" width="9" height="17" rx="4" fill={hat} />
          <path
            d="M36 66C36 80 46 80 54 78"
            stroke="#2b2f35"
            {...stroke(2.6)}
          />
          <circle cx="55" cy="78" r="2.6" fill="#d38b6c" />
        </>
      );
    case 'nightcap':
      return (
        <>
          <path
            d="M35 41C34 10 78 2 91 26C100 40 104 60 102 82C93 70 87 58 86 42C74 34 52 36 35 41Z"
            fill="#9b8cff"
          />
          <rect x="33" y="31" width="54" height="10" rx="5" fill="#7c6ee0" />
          <circle cx="102" cy="86" r="7.5" fill="#f7f1e6" />
        </>
      );
    case 'bandage':
      return (
        <g transform="rotate(-18 72 66)">
          <rect x="64" y="62" width="16" height="7" rx="2" fill="#efe0c8" />
          <circle cx="72" cy="65.5" r="1.4" fill="#d98a7a" />
        </g>
      );
    case 'code':
      return (
        <g
          className="ay-vdot"
          fill="none"
          strokeLinecap="round"
          strokeWidth="3"
        >
          <path d="M92 18H106" stroke="#6ba7d9" />
          <path d="M92 26H110" stroke="#6cc08b" />
          <path d="M92 34H100" stroke="#e0b04f" />
        </g>
      );
    case 'sign':
      return (
        <>
          <path
            d="M92 124V106Q92 96 100 94L104 78"
            stroke={oc}
            strokeWidth="10"
            fill="none"
            strokeLinecap="round"
          />
          <g className="ay-vsign">
            <circle cx="104" cy="72" r="5.4" fill={sk[0]} />
            <rect x="103" y="26" width="3.4" height="44" fill="#8a6a4a" />
            <rect
              x="82"
              y="4"
              width="36"
              height="26"
              rx="4"
              fill="#f7f1e6"
              stroke="#e0b04f"
              strokeWidth="3"
            />
            <rect
              x="98.6"
              y="9"
              width="4.6"
              height="11"
              rx="2"
              fill="#c8453f"
            />
            <circle cx="100.9" cy="24" r="2.6" fill="#c8453f" />
          </g>
        </>
      );
    case 'bubble':
      return (
        <>
          <path
            d="M72 6H110Q116 6 116 12V28Q116 34 110 34H88L80 42V34H72Q66 34 66 28V12Q66 6 72 6Z"
            fill="#f7f1e6"
          />
          <g fill="#7a828b">
            <circle cx="78" cy="20" r="3" className="ay-vdot" />
            <circle
              cx="91"
              cy="20"
              r="3"
              className="ay-vdot"
              style={{ animationDelay: '.4s' }}
            />
            <circle
              cx="104"
              cy="20"
              r="3"
              className="ay-vdot"
              style={{ animationDelay: '.8s' }}
            />
          </g>
        </>
      );
    case 'thumbs':
      return (
        <>
          <path
            d="M92 124V110Q92 102 100 100"
            stroke={oc}
            strokeWidth="10"
            fill="none"
            strokeLinecap="round"
          />
          <g className="ay-vbounce">
            <rect x="94" y="84" width="16" height="16" rx="5" fill={sk[0]} />
            <rect x="99" y="72" width="6" height="14" rx="3" fill={sk[0]} />
          </g>
        </>
      );
    case 'confetti':
      return (
        <>
          {(
            [
              [10, '#e0b04f', 0],
              [28, '#d38b6c', 0.4],
              [46, '#6ba7d9', 0.2],
              [66, '#6cc08b', 0.7],
              [84, '#e0709c', 0.1],
              [104, '#e0b04f', 0.5],
              [18, '#9b8cff', 0.9],
              [94, '#d38b6c', 1.1],
            ] as const
          ).map(([x, fill, delay]) => (
            <g
              key={`${x}-${delay}`}
              className="ay-vfall"
              style={{ animationDelay: `${delay}s` }}
            >
              <rect x={x} y="0" width="5" height="9" rx="1" fill={fill} />
            </g>
          ))}
        </>
      );
    case 'sweat':
      return (
        <g className="ay-vdrop">
          <path d="M86 38Q82 46 86 50Q90 46 86 38Z" fill="#8fd0f0" />
        </g>
      );
    case 'zzz':
      return (
        <g
          fill="#f7f1e6"
          fontFamily="var(--ay-font-sans, sans-serif)"
          fontWeight="700"
        >
          <text className="ay-vz" x="82" y="38" fontSize="14">
            z
          </text>
          <text
            className="ay-vz"
            x="92"
            y="24"
            fontSize="18"
            style={{ animationDelay: '1.3s' }}
          >
            Z
          </text>
        </g>
      );
    default:
      return null;
  }
}

function eyes({ c, state }: DrawCtx): ReactNode {
  const big = c.eyes === 'grandes';
  const eye = (cx: number) => (
    <g className="ay-vblink">
      <ellipse
        cx={cx}
        cy="56"
        rx={big ? 4.2 : 3}
        ry={big ? 5.2 : 4}
        fill={INK}
      />
      {big && <circle cx={cx - 1.4} cy="53.6" r="1.4" fill="#fff" />}
    </g>
  );
  let shape: ReactNode;
  if (state === 'done')
    shape = (
      <path
        d="M44 58Q50 49 56 58M64 58Q70 49 76 58"
        stroke={INK}
        {...stroke(3)}
      />
    );
  else if (state === 'paused')
    shape = (
      <path
        d="M44 56Q50 61 56 56M64 56Q70 61 76 56"
        stroke={INK}
        {...stroke(2.6)}
      />
    );
  else if (state === 'waiting')
    shape = (
      <>
        <ellipse cx="50" cy="55" rx="4.6" ry="6" fill={INK} />
        <ellipse cx="70" cy="55" rx="4.6" ry="6" fill={INK} />
        <circle cx="48.4" cy="52.6" r="1.6" fill="#fff" />
        <circle cx="68.4" cy="52.6" r="1.6" fill="#fff" />
      </>
    );
  else
    shape = (
      <>
        {eye(50)}
        {eye(70)}
      </>
    );
  const lashes =
    c.eyes === 'cilios' && state !== 'done' && state !== 'paused' ? (
      <path d="M44 52L41 49.5M76 52L79 49.5" stroke={INK} {...stroke(2)} />
    ) : null;
  const brow =
    state === 'waiting'
      ? 'M44 42Q50 38 56 42M64 42Q70 38 76 42'
      : state === 'blocked'
        ? 'M44 46L56 41M64 41L76 46'
        : 'M44 45Q50 42 56 45M64 45Q70 42 76 45';
  const hs = colors(c).hs;
  return (
    <>
      <g className={state === 'running' ? 'ay-vlook' : undefined}>
        {shape}
        {lashes}
      </g>
      <path d={brow} stroke={hs} {...stroke(3)} />
    </>
  );
}

function mouth({ c, state }: DrawCtx): ReactNode {
  const mc = c.facial === 'barba' ? '#e0998a' : '#8a3f33';
  switch (state) {
    case 'done':
      return (
        <>
          <path d="M49 68Q60 86 71 68Z" fill={mc} />
          <path d="M52 68.5H68Q60 73 52 68.5Z" fill="#f7f1e6" />
        </>
      );
    case 'blocked':
      return <path d="M52 75Q60 67 68 75" stroke={mc} {...stroke(2.6)} />;
    case 'waiting':
      return <ellipse cx="60" cy="73" rx="3.6" ry="4.4" fill={mc} />;
    case 'paused':
      return <path d="M55 73H65" stroke={mc} {...stroke(2.4)} />;
    case 'running':
      return <path d="M54 72H66" stroke={mc} {...stroke(2.6)} />;
    case 'typing':
      return (
        <g className="ay-vtalk">
          <ellipse cx="60" cy="72" rx="5.4" ry="4.6" fill={mc} />
        </g>
      );
    default:
      return <path d="M51 69Q60 77 69 69" stroke={mc} {...stroke(2.6)} />;
  }
}

function hairTop({ c }: DrawCtx): ReactNode {
  const { hc, hs } = colors(c);
  switch (c.hair) {
    case 'curto':
    case 'longo':
      return hairCap(hc, hs);
    case 'coque':
      return (
        <>
          {hairCap(hc, hs)}
          <circle cx="60" cy="13" r="11" fill={hc} />
          <circle cx="57" cy="10" r="3" fill={hs} fillOpacity=".6" />
        </>
      );
    case 'topete':
      return (
        <>
          {hairCap(hc, hs)}
          <path d="M42 32C42 12 78 6 88 26C78 20 62 20 50 34Z" fill={hc} />
          <path
            d="M52 22C60 16 72 16 80 24"
            stroke={hs}
            strokeWidth="2"
            fill="none"
            strokeLinecap="round"
            strokeOpacity=".6"
          />
        </>
      );
    case 'raspado':
      return (
        <path
          d="M38 56C34 34 46 22 60 22C74 22 86 34 82 56C80 44 72 38 60 38C48 38 40 44 38 56Z"
          fill={hc}
          fillOpacity=".62"
        />
      );
    case 'cacheado':
      return (
        <g fill={hc}>
          <circle cx="46" cy="38" r="9" />
          <circle cx="60" cy="33" r="9" />
          <circle cx="74" cy="38" r="9" />
        </g>
      );
    default:
      return null;
  }
}

function glasses(kind: EffectiveConfig['glasses']): ReactNode {
  const gc = '#2b2f35';
  if (kind === 'quadrado')
    return (
      <>
        <g fill="#fff" fillOpacity=".1" stroke={gc} strokeWidth="2.6">
          <rect x="42" y="48" width="16" height="14" rx="3" />
          <rect x="62" y="48" width="16" height="14" rx="3" />
        </g>
        <path d="M58 54H62" stroke={gc} strokeWidth="2.6" />
      </>
    );
  if (kind === 'redondo')
    return (
      <>
        <g fill="#fff" fillOpacity=".1" stroke={gc} strokeWidth="2.4">
          <circle cx="50" cy="56" r="8.6" />
          <circle cx="70" cy="56" r="8.6" />
        </g>
        <path d="M58.6 55H61.4" stroke={gc} strokeWidth="2.4" />
      </>
    );
  if (kind === 'escuros')
    return (
      <>
        <g fill="#15171a">
          <rect x="41" y="48" width="18" height="12" rx="5" />
          <rect x="61" y="48" width="18" height="12" rx="5" />
        </g>
        <path d="M59 52H61" stroke="#15171a" strokeWidth="2.6" />
        <path
          d="M44 51L50 51"
          stroke="#fff"
          strokeOpacity=".4"
          {...stroke(1.6)}
        />
      </>
    );
  return null;
}
