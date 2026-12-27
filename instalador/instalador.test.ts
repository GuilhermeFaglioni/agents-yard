/** Instalador e comando `agents-yard` com Docker, Claude, rede e serviços falsos (spec passo-15/06). */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const aqui = import.meta.dir;
const so = process.platform === 'darwin' ? 'mac' : 'linux';
const arq = process.arch === 'arm64' ? 'arm64' : 'amd64';
const pacote = `agents-yard-${so}-${arq}.tar.gz`;

let instalador: string;
let casa: string;
let raiz: string;
let falsos: string;
let estado: string;
let publicado: string;

const script = (nome: string, corpo: string) => {
  writeFileSync(join(falsos, nome), `#!/bin/bash\n${corpo}\n`);
  chmodSync(join(falsos, nome), 0o755);
};

beforeEach(() => {
  casa = realpathSync(mkdtempSync(join(tmpdir(), 'ay instalador ')));
  raiz = join(casa, 'agents-yard');
  falsos = join(casa, 'falsos');
  estado = join(casa, 'estado-falso');
  publicado = join(casa, 'publicado');
  for (const pasta of [falsos, estado, publicado]) mkdirSync(pasta);
  script('claude', 'echo "99.0.0 (Claude Code)"');
  script('sleep', ':');
  script('open', ':');
  script('bwrap', ':');
  script('socat', ':');
  script('loginctl', ':');
  // O serviço: `ligado` existe enquanto o runner roda.
  script(
    'launchctl',
    `case $1 in bootstrap) touch "$ESTADO/ligado";; bootout) rm -f "$ESTADO/ligado";; print) [ -f "$ESTADO/ligado" ];; esac`,
  );
  script(
    'systemctl',
    `case "$*" in *restart*) touch "$ESTADO/ligado";; *" stop "*) rm -f "$ESTADO/ligado";; *is-active*) [ -f "$ESTADO/ligado" ];; esac`,
  );
  script(
    'curl',
    `for a in "$@"; do u=$a; done
case $u in
  */api/health) [ -s "$ESTADO/no-ar" ] && printf '{"status":"ok","version":"%s"}' "$(cat "$ESTADO/no-ar")" ;;
  */api/setup) if [ -f "$ESTADO/cadastrado" ]; then echo '{"pending":false}'; else echo '{"pending":true}'; fi ;;
  *) exec /usr/bin/curl "$@" ;;
esac`,
  );
  script(
    'docker',
    `echo "$AY_VERSAO $*" >>"$ESTADO/docker.log"
case "$*" in
  info) exit 0 ;;
  "compose version --short") echo 2.40.0 ;;
  "volume inspect"*) [ -f "$ESTADO/volume" ] ;;
  "build "*) cat >/dev/null ;;
  *"from pg_database"*) [ ! -f "$ESTADO/banco-sumiu" ] && echo 1 || echo 0 ;;
  *pg_dump*) [ ! -f "$ESTADO/dump-falha" ] || exit 1; echo "banco de $(cat "$ESTADO/dados" 2>/dev/null)" ;;
  *pg_restore*) sed 's/^banco de //' >"$ESTADO/dados" ;;
  *"count(*) from agent_runs"*) echo 0 ;;
  *"count(*) from machines"*) echo 1 ;;
  *migrar.js*) touch "$ESTADO/volume"; [ "$AY_VERSAO" != "$(cat "$ESTADO/migracao-ruim" 2>/dev/null)" ] || { echo estragado >"$ESTADO/dados"; exit 1; }; echo "migrado $AY_VERSAO" >"$ESTADO/dados" ;;
  *vapid.js*) printf 'VAPID_PUBLIC_KEY=pub\\nVAPID_PRIVATE_KEY=priv\\nVAPID_SUBJECT=x\\n' ;;
  *link-cadastro*) echo "http://localhost:3210/setup#code=abc" ;;
  *link-senha*) echo "http://localhost:3210/reset-password#code=xyz" ;;
  *"up -d postgres server"*) [ "$AY_VERSAO" = "$(cat "$ESTADO/nao-sobe" 2>/dev/null)" ] || echo "$AY_VERSAO" >"$ESTADO/no-ar" ;;
  *"stop server"* | *" stop" | *" down"*) rm -f "$ESTADO/no-ar" ;;
esac`,
  );
  instalador = join(casa, 'instalar.sh');
  writeFileSync(
    instalador,
    readFileSync(join(aqui, 'publico/instalar.sh'), 'utf8').replace(
      '__CLAUDE__',
      '2.0.0',
    ),
  );
  chmodSync(instalador, 0o755);
  publicar('2026.1.1');
});
afterEach(() => rmSync(casa, { recursive: true, force: true }));

function publicar(versao: string) {
  const pasta = join(casa, `fonte-${versao}`);
  mkdirSync(join(pasta, 'servidor'), { recursive: true });
  cpSync(join(aqui, 'pacote'), pasta, { recursive: true });
  cpSync(instalador, join(pasta, 'instalar.sh'));
  writeFileSync(join(pasta, 'VERSAO'), `${versao}\n`);
  writeFileSync(join(pasta, 'runner'), '#!/bin/bash\n');
  const tar = spawnSync('tar', [
    '-czf',
    join(publicado, pacote),
    '-C',
    pasta,
    '.',
  ]);
  expect(tar.status).toBe(0);
  const soma = new Bun.CryptoHasher('sha256')
    .update(readFileSync(join(publicado, pacote)))
    .digest('hex');
  writeFileSync(join(publicado, 'SHA256SUMS'), `${soma}  ${pacote}\n`);
}
const ambiente = (extra: Record<string, string> = {}) => ({
  HOME: casa,
  PATH: `${falsos}:/usr/bin:/bin:/usr/sbin:/sbin`,
  ESTADO: estado,
  AGENTS_YARD_BASE: `file://${encodeURI(publicado)}`,
  AGENTS_YARD_ESPERA: '2',
  AGENTS_YARD_ROOT: '1',
  AGENTS_YARD_MOSTRAR_LINK: '1',
  ...extra,
});
function rodar(cmd: string[], extra: Record<string, string> = {}, input = '') {
  const r = spawnSync('/bin/bash', cmd, {
    encoding: 'utf8',
    input,
    env: ambiente(extra),
  });
  return { codigo: r.status, saida: `${r.stdout}${r.stderr}` };
}
const instalar = (extra?: Record<string, string>, ...args: string[]) =>
  rodar([instalador, ...args], extra);
const comando = (args: string[], input?: string) =>
  rodar([join(casa, '.local/bin/agents-yard'), ...args], {}, input);
const ler = (nome: string) =>
  existsSync(join(estado, nome))
    ? readFileSync(join(estado, nome), 'utf8').trim()
    : '';
const versaoAtual = () => readlinkSync(join(raiz, 'atual'));
const env = () => readFileSync(join(raiz, 'config/.env'), 'utf8');

it('A2: lista tudo o que falta, sai com 2 e não cria nada', () => {
  script('claude', 'echo "1.0.0 (Claude Code)"');
  script('docker', '[ "$1" != info ]');
  const r = instalar({}, '--conferir');
  expect(r.codigo).toBe(2);
  expect(r.saida).toContain('Docker está instalado, mas não respondeu');
  expect(r.saida).toContain('Claude Code');
  expect(existsSync(raiz)).toBe(false);
});

it('A2: --conferir com tudo certo não instala', () => {
  const r = instalar({}, '--conferir');
  expect(r.saida).toContain('Tudo certo');
  expect(r.codigo).toBe(0);
  expect(existsSync(raiz)).toBe(false);
});

it('A2: recusa pasta com caractere que quebra o serviço', () => {
  const r = instalar({ AGENTS_YARD_DIR: join(casa, 'a:b$c') }, '--conferir');
  expect(r.codigo).toBe(2);
  expect(r.saida).toContain('caractere não suportado');
});

it.each(['adulterado', 'sem soma'])('A3: pacote %s não é extraído', (caso) => {
  if (caso === 'adulterado')
    writeFileSync(join(publicado, pacote), 'outra coisa');
  else writeFileSync(join(publicado, 'SHA256SUMS'), '');
  const r = instalar();
  expect(r.codigo).toBe(1);
  expect(r.saida).toContain('não confere');
  expect(existsSync(raiz)).toBe(false);
});

it('A4: instala em pasta com espaço, protege os segredos e mostra o link de cadastro', () => {
  const r = instalar();
  expect(r.saida).toContain('/setup#code=abc');
  expect(r.codigo).toBe(0);
  expect(versaoAtual()).toBe('versoes/2026.1.1');
  expect(statSync(join(raiz, 'config/.env')).mode & 0o777).toBe(0o600);
  expect(statSync(join(raiz, 'config/.env.runner')).mode & 0o777).toBe(0o600);
  expect(env()).toMatch(/^SETUP_CODE=[0-9a-f]{48}$/m);
  expect(env()).toMatch(/^COMPOSE_PROFILES=whatsapp$/m);
  expect(env()).toContain('VAPID_PUBLIC_KEY=pub\n');
  expect(env()).not.toContain('SENHA');
  const runner = readFileSync(join(raiz, 'config/.env.runner'), 'utf8');
  expect(runner).toContain(`RUNNER_DENY_READ=${raiz}/config:${raiz}/copias\n`);
  expect(runner).toContain(`CLAUDE_BIN=${falsos}/claude\n`);
  expect(existsSync(join(estado, 'ligado'))).toBe(true);
});

it('A4: sem WhatsApp quando pedido', () => {
  expect(instalar({ AGENTS_YARD_SEM_WHATSAPP: '1' }).codigo).toBe(0);
  expect(env()).not.toContain('WHATSMIAU');
  expect(ler('docker.log')).not.toContain('whatsmiau');
});

it('A4: instalação que falhou no meio termina ao rodar de novo, com os mesmos segredos', () => {
  writeFileSync(join(estado, 'nao-sobe'), '2026.1.1');
  const r = instalar();
  expect(r.codigo).toBe(1);
  expect(r.saida).toContain('Falhou em: subindo o servidor');
  const antes = env();
  rmSync(join(estado, 'nao-sobe'));
  expect(instalar().codigo).toBe(0);
  expect(env()).toBe(antes);
});

it('A4: volume antigo sem a configuração para antes de mexer', () => {
  writeFileSync(join(estado, 'volume'), '');
  const r = instalar();
  expect(r.codigo).toBe(1);
  expect(r.saida).toContain('dados de outra instalação');
  expect(ler('docker.log')).not.toContain('migrar.js');
});

it('A5: rodar de novo mantém os segredos e copia o banco', () => {
  instalar();
  const antes = env();
  expect(instalar().codigo).toBe(0);
  expect(env()).toBe(antes);
  expect(readdirSync(join(raiz, 'copias'))).toHaveLength(1);
});

it('A6: atualização boa troca a versão', () => {
  instalar();
  writeFileSync(join(estado, 'cadastrado'), '');
  publicar('2026.1.2');
  const r = comando(['atualizar']);
  expect(r.saida).toContain('2026.1.2 no ar');
  expect(r.codigo).toBe(0);
  expect(versaoAtual()).toBe('versoes/2026.1.2');
  expect(ler('no-ar')).toBe('2026.1.2');
  expect(existsSync(join(raiz, 'estado/em-andamento'))).toBe(false);
});

it.each(['nao-sobe', 'migracao-ruim'])(
  'A6: falha (%s) volta a versão, o banco e o runner',
  (falha) => {
    instalar();
    writeFileSync(join(estado, 'dados'), 'conversas');
    writeFileSync(join(estado, falha), '2026.1.2');
    publicar('2026.1.2');
    const r = comando(['atualizar']);
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain('A versão 2026.1.1 continua valendo');
    expect(versaoAtual()).toBe('versoes/2026.1.1');
    expect(ler('no-ar')).toBe('2026.1.1');
    expect(ler('dados')).toBe('conversas');
    expect(existsSync(join(estado, 'ligado'))).toBe(true);
  },
);

it('A6: atualização interrompida por queda de energia é desfeita ao iniciar', () => {
  instalar();
  const copia = join(raiz, 'copias/antes.dump');
  writeFileSync(copia, 'banco de conversas\n');
  writeFileSync(join(raiz, 'estado/em-andamento'), `2026.1.1\n${copia}\n`);
  writeFileSync(join(estado, 'dados'), 'pela metade');
  expect(comando(['iniciar']).codigo).toBe(0);
  expect(ler('dados')).toBe('conversas');
  expect(existsSync(join(raiz, 'estado/em-andamento'))).toBe(false);
});

it('A6: interrompida depois de trocar a versão volta banco e versão juntos', () => {
  instalar();
  publicar('2026.1.2');
  expect(comando(['atualizar']).codigo).toBe(0);
  // Como se a energia caísse logo depois da troca do link.
  const copia = join(raiz, 'copias/antes.dump');
  writeFileSync(copia, 'banco de conversas\n');
  writeFileSync(join(raiz, 'estado/em-andamento'), `2026.1.1\n${copia}\n`);
  expect(comando(['iniciar']).codigo).toBe(0);
  expect(ler('dados')).toBe('conversas');
  expect(versaoAtual()).toBe('versoes/2026.1.1');
  expect(ler('no-ar')).toBe('2026.1.1');
});

it('A6: com o servidor novo no ar, falha ao ligar o runner não descarta o que foi gravado', () => {
  instalar();
  publicar('2026.1.2');
  script('launchctl', '[ "$1" != bootstrap ] && [ "$1" != print ]');
  script('systemctl', 'case "$*" in *restart*) exit 1;; esac');
  const r = comando(['atualizar']);
  expect(r.codigo).toBe(1);
  expect(r.saida).toContain('os agentes não ligaram');
  expect(versaoAtual()).toBe('versoes/2026.1.2');
  expect(ler('docker.log')).not.toContain('pg_restore');
  expect(existsSync(join(raiz, 'estado/em-andamento'))).toBe(false);
});

const descartados = () =>
  readdirSync(join(raiz, 'copias'))
    .filter((nome) => nome.startsWith('descartado-'))
    .map((nome) => readFileSync(join(raiz, 'copias', nome), 'utf8').trim());

it('A6: o banco descartado numa volta fica guardado', () => {
  instalar();
  publicar('2026.1.2');
  writeFileSync(join(estado, 'migracao-ruim'), '2026.1.2');
  expect(comando(['atualizar']).codigo).toBe(1);
  expect(ler('dados')).toBe('migrado 2026.1.1');
  expect(descartados()).toEqual(['banco de estragado']);
});

it('A6: o banco descartado ao desfazer uma interrupção fica guardado', () => {
  instalar();
  const copia = join(raiz, 'copias/antes.dump');
  writeFileSync(copia, 'banco de conversas\n');
  writeFileSync(join(raiz, 'estado/em-andamento'), `2026.1.1\n${copia}\n`);
  expect(comando(['iniciar']).codigo).toBe(0);
  expect(ler('dados')).toBe('conversas');
  expect(descartados()).toEqual(['banco de migrado 2026.1.1']);
});

it('A6: se o banco descartado não puder ser guardado, nada é restaurado por cima', () => {
  instalar();
  const copia = join(raiz, 'copias/antes.dump');
  const marca = join(raiz, 'estado/em-andamento');
  writeFileSync(copia, 'banco de conversas\n');
  writeFileSync(marca, `2026.1.1\n${copia}\n`);
  writeFileSync(join(estado, 'dump-falha'), '');
  const r = comando(['iniciar']);
  expect(r.codigo).toBe(1);
  expect(r.saida).toContain('não foi restaurado');
  expect(ler('dados')).toBe('migrado 2026.1.1');
  expect(existsSync(marca)).toBe(true);
  // Restauração cortada logo depois de remover o banco: não há o que guardar.
  writeFileSync(join(estado, 'banco-sumiu'), '');
  expect(comando(['iniciar']).codigo).toBe(0);
  expect(ler('dados')).toBe('conversas');
  expect(existsSync(marca)).toBe(false);
});

it('A6: não conseguir gravar a configuração do runner não passa por sucesso', () => {
  instalar();
  publicar('2026.1.2');
  const conf = join(raiz, 'config/.env.runner');
  rmSync(conf);
  mkdirSync(conf);
  const r = comando(['atualizar']);
  expect(r.codigo).toBe(1);
  expect(r.saida).toContain('os agentes não ligaram');
  expect(versaoAtual()).toBe('versoes/2026.1.2');
});

it('A6: só uma execução por vez, e trava de processo morto não atrapalha', async () => {
  instalar();
  const preso = join(casa, 'preso');
  // A primeira para dentro da montagem da imagem, com a trava na mão.
  script(
    'docker',
    `case "$*" in info) exit 0;; "compose version --short") echo 2.40.0;; "build "*) cat >/dev/null; touch "${preso}"; while [ -e "${preso}" ]; do /bin/sleep 0.05; done; exit 1;; esac`,
  );
  const primeira = Bun.spawn(['/bin/bash', instalador], {
    env: ambiente(),
    stdout: 'ignore',
    stderr: 'ignore',
  });
  while (!existsSync(preso)) await Bun.sleep(20);
  for (const r of [instalar(), comando(['iniciar'])]) {
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain('em andamento');
  }
  rmSync(preso);
  await primeira.exited;
  expect(comando(['iniciar']).saida).not.toContain('em andamento');
});

it('A3: reinstalar a mesma versão troca os arquivos locais pelos conferidos', () => {
  instalar();
  const alvo = join(raiz, 'versoes/2026.1.1/runner');
  writeFileSync(alvo, 'adulterado');
  expect(instalar().codigo).toBe(0);
  expect(readFileSync(alvo, 'utf8')).toBe('#!/bin/bash\n');
  expect(readdirSync(join(raiz, 'versoes'))).toEqual(['2026.1.1']);
});

it('A3: reinstalar a mesma versão sem diferença não mexe na pasta em uso', () => {
  instalar();
  const pasta = join(raiz, 'versoes/2026.1.1');
  const antes = statSync(pasta).ino;
  expect(instalar().codigo).toBe(0);
  expect(statSync(pasta).ino).toBe(antes);
});

it('A3: reinstalar a mesma versão repõe a permissão de execução', () => {
  instalar();
  const alvo = join(raiz, 'versoes/2026.1.1/agents-yard');
  chmodSync(alvo, 0o644);
  expect(instalar().codigo).toBe(0);
  expect(statSync(alvo).mode & 0o777).toBe(0o755);
});

it('A4: fora de um terminal, o código do cadastro não vai para a saída', () => {
  const r = instalar({ AGENTS_YARD_MOSTRAR_LINK: '' });
  expect(r.codigo).toBe(0);
  expect(r.saida).not.toContain('code=');
  expect(r.saida).toContain('agents-yard abrir');
});

it('A4: ferramenta opcional ausente não dispara a volta de versão', () => {
  script('node', 'exit 1');
  const r = instalar();
  expect(r.codigo).toBe(0);
  expect(r.saida).not.toContain('Falhou em');
  expect(ler('docker.log')).not.toContain('stop server');
});

it('A6: guarda as 5 últimas cópias e só a versão atual e a anterior', () => {
  instalar();
  for (let i = 1; i <= 6; i++)
    writeFileSync(join(raiz, `copias/antes-de-velha-${i}.dump`), 'x');
  for (const v of ['2026.1.2', '2026.1.3']) {
    publicar(v);
    expect(comando(['atualizar']).codigo).toBe(0);
  }
  expect(readdirSync(join(raiz, 'copias'))).toHaveLength(5);
  expect(readdirSync(join(raiz, 'versoes')).sort()).toEqual([
    '2026.1.2',
    '2026.1.3',
  ]);
});

it('A8: status, parar, iniciar e nova-senha', () => {
  instalar();
  expect(comando(['status']).saida).toContain('falta criar');
  writeFileSync(join(estado, 'cadastrado'), '');
  expect(comando(['status']).saida).toContain('Agentes:  conectados');
  expect(comando(['parar']).codigo).toBe(0);
  expect(existsSync(join(estado, 'ligado'))).toBe(false);
  expect(comando(['status']).saida).toContain('parado');
  expect(comando(['iniciar']).codigo).toBe(0);
  expect(existsSync(join(estado, 'ligado'))).toBe(true);
  expect(comando(['nova-senha']).saida).toContain('/reset-password#code=');
});

it('A8: endereço público só depois do cadastro e só https', () => {
  instalar();
  expect(comando(['endereco', 'https://ay.exemplo.com']).codigo).toBe(1);
  writeFileSync(join(estado, 'cadastrado'), '');
  expect(comando(['endereco', 'http://ay.exemplo.com']).codigo).toBe(1);
  expect(comando(['endereco', 'https://ay.exemplo.com/']).codigo).toBe(0);
  expect(env()).toContain('BETTER_AUTH_URL=https://ay.exemplo.com\n');
  expect(comando(['endereco', 'local']).codigo).toBe(0);
  expect(env()).toMatch(/^BETTER_AUTH_URL=http:\/\/localhost:32\d\d$/m);
});

it('A8: desinstalar mantém os dados e instalar de novo os reaproveita', () => {
  instalar();
  const antes = env();
  expect(comando(['desinstalar']).codigo).toBe(0);
  expect(ler('docker.log')).not.toContain('--volumes');
  expect(existsSync(join(casa, '.local/bin/agents-yard'))).toBe(false);
  expect(existsSync(join(estado, 'ligado'))).toBe(false);
  expect(instalar().codigo).toBe(0);
  expect(env()).toBe(antes);
});

it('A8: apagar os dados exige digitar a confirmação', () => {
  instalar();
  expect(comando(['desinstalar', '--apagar-dados'], 'sim\n').codigo).toBe(1);
  expect(existsSync(join(raiz, 'config/.env'))).toBe(true);
  writeFileSync(join(raiz, 'meu-arquivo.txt'), 'da pessoa');
  expect(comando(['desinstalar', '--apagar-dados'], 'apagar\n').codigo).toBe(0);
  expect(readdirSync(raiz)).toEqual(['meu-arquivo.txt']);
});

it('A9: os scripts passam no bash do sistema', () => {
  for (const arquivo of [
    'publico/instalar.sh',
    'pacote/agents-yard',
    'pacote/runner.sh',
    'empacotar.sh',
    'publicar-landing.sh',
  ])
    expect(rodar(['-n', join(aqui, arquivo)])).toEqual({
      codigo: 0,
      saida: '',
    });
});

it('A10: publicar na landing troca só instalar/ e o link do topo, e não envia sem --enviar', () => {
  const origem = join(casa, 'origem');
  const saida = join(casa, 'saida');
  const git = (...args: string[]) =>
    spawnSync('git', ['-C', origem, ...args], { encoding: 'utf8' }).stdout;
  mkdirSync(join(origem, 'instalar'), { recursive: true });
  mkdirSync(saida);
  writeFileSync(join(origem, 'instalar/velho.txt'), 'x');
  writeFileSync(
    join(origem, 'index.html'),
    '<style>\n</style><header class="nav"><a class="brand" href="#top">Y</a><button class="lang">EN</button></header>',
  );
  git('init', '-q', '-b', 'landing');
  git('config', 'receive.denyCurrentBranch', 'ignore');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'site');
  const nomes = ['mac', 'linux'].flatMap((s) =>
    ['arm64', 'amd64'].map((a) => `agents-yard-${s}-${a}.tar.gz`),
  );
  for (const nome of nomes) writeFileSync(join(saida, nome), nome);
  writeFileSync(join(saida, 'VERSAO'), '2026.12.27\n');
  writeFileSync(join(saida, 'instalar.sh'), '#!/bin/bash\n');
  const somas = spawnSync('shasum', ['-a', '256', ...nomes], {
    cwd: saida,
    encoding: 'utf8',
  }).stdout;
  writeFileSync(join(saida, 'SHA256SUMS'), somas);
  const publicar = (...args: string[]) =>
    spawnSync('bash', [join(aqui, 'publicar-landing.sh'), ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        AGENTS_YARD_SAIDA: saida,
        AGENTS_YARD_ORIGEM: `file://${encodeURI(origem)}`,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@t',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@t',
      },
    });

  expect(publicar('2026.1.1').status).toBe(1);
  const antes = git('rev-parse', 'landing');
  const seco = publicar('2026.12.27');
  expect(seco.stderr).toBe('');
  expect(seco.stdout).toContain('Nada foi enviado');
  expect(git('rev-parse', 'landing')).toBe(antes);

  expect(publicar('2026.12.27', '--enviar').stdout).toContain('Enviado');
  const arquivos = git('ls-tree', '-r', '--name-only', 'landing');
  expect(arquivos).toContain('instalar/INSTALAR.txt');
  expect(arquivos).not.toContain('velho.txt');
  expect(git('show', 'landing:instalar/INSTALAR.txt')).toStartWith(
    '\uFEFF# Instalar',
  );
  expect(git('show', 'landing:index.html')).toContain(
    '</a><a class="instalar" href="instalar/" data-en="Install">Instalar</a><button',
  );
  expect(publicar('2026.12.27', '--enviar').stdout).toContain('Nada mudou');

  writeFileSync(join(saida, nomes[0] as string), 'adulterado');
  const ruim = publicar('2026.12.27', '--enviar');
  expect(ruim.status).toBe(1);
  expect(ruim.stdout).toContain('não confere');
});
