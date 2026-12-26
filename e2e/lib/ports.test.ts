import { describe, expect, it } from 'bun:test';
import { createServer } from 'node:net';
import { parsePort, pickFreePort, resolvePorts } from './ports';

const sequence = (...ports: number[]) => {
  const queue = [...ports];
  return () => {
    const next = queue.shift();
    if (next === undefined) throw new Error('sem portas');
    return next;
  };
};

describe('portas do E2E', () => {
  it('A1: usa E2E_API_PORT e E2E_WEB_PORT quando definidas', () => {
    expect(
      resolvePorts({ E2E_API_PORT: '4100', E2E_WEB_PORT: '4200' }, sequence()),
    ).toEqual({ api: 4100, web: 4200 });
  });

  it('A1: escolhe portas livres e distintas quando não definidas', () => {
    expect(resolvePorts({}, sequence(5001, 5001, 5002))).toEqual({
      api: 5001,
      web: 5002,
    });
  });

  it('A1: completa só a porta que falta', () => {
    expect(
      resolvePorts({ E2E_API_PORT: '4100' }, sequence(4100, 4300)),
    ).toEqual({ api: 4100, web: 4300 });
  });

  it('A1: com E2E_REUSE_STACK=1 e sem portas usa 3000 e 5173 (a pilha de pé noutro terminal)', () => {
    expect(resolvePorts({ E2E_REUSE_STACK: '1' }, sequence())).toEqual({
      api: 3000,
      web: 5173,
    });
  });

  it('A1: recusa porta inválida citando a variável', () => {
    expect(() => parsePort('E2E_API_PORT', 'abc')).toThrow(/E2E_API_PORT/);
    expect(() => parsePort('E2E_WEB_PORT', '70000')).toThrow(/E2E_WEB_PORT/);
    expect(() => parsePort('E2E_WEB_PORT', '0')).toThrow(/E2E_WEB_PORT/);
    expect(parsePort('E2E_WEB_PORT', undefined)).toBeUndefined();
    expect(parsePort('E2E_WEB_PORT', '')).toBeUndefined();
  });

  it('A1: recusa API e web na mesma porta', () => {
    expect(() =>
      resolvePorts({ E2E_API_PORT: '4100', E2E_WEB_PORT: '4100' }, sequence()),
    ).toThrow(/mesma porta/);
  });

  it('A1: pickFreePort devolve uma porta que dá para escutar', async () => {
    const port = pickFreePort();
    expect(port).toBeGreaterThan(0);
    const server = createServer();
    await new Promise<void>((done, fail) => {
      server.once('error', fail);
      server.listen(port, '127.0.0.1', () => done());
    });
    await new Promise<void>((done) => server.close(() => done()));
  });
});
