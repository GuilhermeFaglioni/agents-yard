import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Dimensões do cabeçalho IHDR de um PNG; `null` se não for PNG. */
export function pngSize(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.length < 24 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b))
    return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR') return null;
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

type Icon = { src?: string; sizes?: string; type?: string; purpose?: string };
const REQUIRED_FIELDS = [
  'id',
  'name',
  'short_name',
  'start_url',
  'scope',
  'display',
  'theme_color',
  'background_color',
] as const;
const INSTALLABLE_DISPLAY = ['standalone', 'fullscreen', 'minimal-ui'];
const SW_HANDLERS = ['fetch', 'push', 'notificationclick'];

/**
 * Auditoria estática dos requisitos de instalação da PWA (spec passo-12/16, R2). Substitui a categoria
 * PWA do Lighthouse (removida no Lighthouse 12 e sem Chromium neste ambiente).
 */
function checkPwa(dist: string): string[] {
  const problems: string[] = [];
  const manifestPath = join(dist, 'manifest.webmanifest');
  if (!existsSync(manifestPath))
    return ['manifest.webmanifest ausente no build'];
  const html = existsSync(join(dist, 'index.html'))
    ? readFileSync(join(dist, 'index.html'), 'utf8')
    : '';
  if (!/<link[^>]+rel=["']?manifest["']?/i.test(html))
    problems.push('index.html sem <link rel="manifest">');
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch {
    return [...problems, 'manifest.webmanifest não é JSON válido'];
  }
  for (const field of REQUIRED_FIELDS)
    if (typeof manifest[field] !== 'string' || !manifest[field])
      problems.push(`manifest sem ${field}`);
  if (
    typeof manifest.display === 'string' &&
    !INSTALLABLE_DISPLAY.includes(manifest.display)
  )
    problems.push(
      `manifest com display inválido para instalação: ${manifest.display}`,
    );
  const icons = (Array.isArray(manifest.icons) ? manifest.icons : []) as Icon[];
  for (const size of ['192x192', '512x512'])
    if (
      !icons.some(
        (i) =>
          i.type === 'image/png' &&
          i.sizes === size &&
          (i.purpose ?? 'any').split(/\s+/).includes('any'),
      )
    )
      problems.push(`manifest sem ícone PNG ${size}`);
  if (!icons.some((i) => (i.purpose ?? '').split(/\s+/).includes('maskable')))
    problems.push('manifest sem ícone maskable');
  for (const icon of icons) {
    if (icon.type !== 'image/png' || !icon.src) continue;
    const file = join(dist, icon.src.replace(/^\//, ''));
    if (!existsSync(file)) {
      problems.push(`ícone ausente no build: ${icon.src}`);
      continue;
    }
    const size = pngSize(new Uint8Array(readFileSync(file)));
    const actual = size ? `${size.width}x${size.height}` : 'formato inválido';
    if (actual !== icon.sizes)
      problems.push(`ícone ${icon.src} tem ${actual}, declarado ${icon.sizes}`);
  }
  const swPath = join(dist, 'sw.js');
  if (existsSync(swPath)) {
    const sw = readFileSync(swPath, 'utf8');
    for (const handler of SW_HANDLERS)
      if (!new RegExp(`addEventListener\\(\\s*["'\`]${handler}["'\`]`).test(sw))
        problems.push(`sw.js sem handler ${handler}`);
  }
  return problems;
}

/** Verifica o bundle (A8): sem Google Fonts, com service worker e PWA instalável. Devolve os problemas achados. */
export function checkDist(dist: string): string[] {
  if (!existsSync(dist)) return [`dist ausente: ${dist}`];
  const problems: string[] = [];
  for (const f of walk(dist))
    if (readFileSync(f, 'utf8').includes('fonts.googleapis.com'))
      problems.push(`referencia fonts.googleapis.com: ${f}`);
  if (!existsSync(join(dist, 'sw.js'))) problems.push('sw.js ausente no build');
  problems.push(...checkPwa(dist));
  return problems;
}

if (import.meta.main) {
  const problems = checkDist(join(import.meta.dir, '..', 'dist'));
  for (const p of problems) console.error(`check-dist: ${p}`);
  if (problems.length > 0) process.exit(1);
  console.log('check-dist: ok');
}
