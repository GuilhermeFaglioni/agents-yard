/** Junta os avisos de licença das bibliotecas que vão no pacote (npm de produção e módulos Go). */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const raiz = resolve(import.meta.dir, '..');
const textos = new Map<string, Set<string>>();
const semTexto: string[] = [];
const juntar = (nome: string, pasta: string, licenca: string) => {
  const arquivos = readdirSync(pasta).filter((f) =>
    /^(licen[cs]e|copying|notice)/i.test(f),
  );
  if (!arquivos.length) semTexto.push(`${nome}: ${licenca}`);
  for (const arquivo of arquivos) {
    let texto: string;
    try {
      texto = readFileSync(join(pasta, arquivo), 'utf8').trim();
    } catch {
      continue;
    }
    if (!textos.has(texto)) textos.set(texto, new Set());
    textos.get(texto)?.add(nome);
  }
};

function pastaDe(nome: string, de: string): string | undefined {
  for (let pasta = de; ; pasta = dirname(pasta)) {
    const alvo = join(pasta, 'node_modules', nome);
    if (existsSync(join(alvo, 'package.json'))) return realpathSync(alvo);
    if (pasta === dirname(pasta)) return undefined;
  }
}
const vistos = new Set<string>();
function andar(pasta: string) {
  if (vistos.has(pasta)) return;
  vistos.add(pasta);
  const pkg = JSON.parse(readFileSync(join(pasta, 'package.json'), 'utf8'));
  if (!String(pkg.name).startsWith('@agents-yard/'))
    juntar(`${pkg.name}@${pkg.version}`, pasta, String(pkg.license ?? '?'));
  for (const nome of Object.keys({
    ...pkg.dependencies,
    ...pkg.optionalDependencies,
    ...pkg.peerDependencies,
  })) {
    const dep = pastaDe(nome, pasta);
    if (dep) andar(dep);
  }
}
andar(join(raiz, 'apps/server'));
andar(join(raiz, 'apps/web'));

const go = spawnSync(
  'go',
  [
    'list',
    '-deps',
    '-f',
    '{{with .Module}}{{.Path}} {{.Version}} {{.Dir}}{{end}}',
    './...',
  ],
  { cwd: join(raiz, 'runner'), encoding: 'utf8' },
);
if (go.status !== 0) throw new Error(go.stderr);
for (const linha of new Set(go.stdout.split('\n').filter(Boolean))) {
  const [nome, versao, ...pasta] = linha.split(' ');
  if (versao) juntar(`${nome}@${versao}`, pasta.join(' '), '?');
}
const goroot = spawnSync('go', ['env', 'GOROOT'], { encoding: 'utf8' });
// No Homebrew a licença do Go fica uma pasta acima do GOROOT.
const pastaGo = [goroot.stdout.trim(), dirname(goroot.stdout.trim())].find(
  (pasta) => existsSync(join(pasta, 'LICENSE')),
);
if (!pastaGo) throw new Error('Licença do Go não encontrada');
juntar('Go', pastaGo, 'BSD-3-Clause');

console.log(
  'O Agents Yard usa as bibliotecas abaixo, cada uma com a sua licença.\n',
);
if (semTexto.length)
  console.log(
    `Sem arquivo de licença próprio:\n${[...new Set(semTexto)].sort().join('\n')}\n`,
  );
for (const [texto, nomes] of textos)
  console.log(
    `${'='.repeat(80)}\n${[...nomes].sort().join('\n')}\n${'-'.repeat(80)}\n${texto}\n`,
  );
