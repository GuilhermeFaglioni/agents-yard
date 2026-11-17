import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Verifica o bundle (A8): sem Google Fonts e com service worker. Devolve os problemas achados. */
export function checkDist(dist: string): string[] {
  if (!existsSync(dist)) return [`dist ausente: ${dist}`];
  const problems: string[] = [];
  for (const f of walk(dist))
    if (readFileSync(f, 'utf8').includes('fonts.googleapis.com'))
      problems.push(`referencia fonts.googleapis.com: ${f}`);
  if (!existsSync(join(dist, 'sw.js'))) problems.push('sw.js ausente no build');
  return problems;
}

if (import.meta.main) {
  const problems = checkDist(join(import.meta.dir, '..', 'dist'));
  for (const p of problems) console.error(`check-dist: ${p}`);
  if (problems.length > 0) process.exit(1);
  console.log('check-dist: ok');
}
