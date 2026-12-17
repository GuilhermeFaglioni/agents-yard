import { describe, expect, it } from 'bun:test';
import { devServerOptions } from './devServer';

describe('servidor de dev do Vite', () => {
  it('A2: sem ambiente usa 5173 e o proxy para http://localhost:3000', () => {
    const options = devServerOptions({});
    expect(options.port).toBe(5173);
    expect(options.strictPort).toBe(false);
    expect(options.proxy['/api']).toEqual({
      target: 'http://localhost:3000',
      ws: true,
    });
    expect(options.proxy['/hooks']).toEqual({
      target: 'http://localhost:3000',
    });
  });

  it('A2: WEB_PORT fixa a porta com strictPort e API_PROXY_TARGET muda o alvo do proxy', () => {
    const options = devServerOptions({
      WEB_PORT: '41234',
      API_PROXY_TARGET: 'http://localhost:41000',
    });
    expect(options.port).toBe(41234);
    expect(options.strictPort).toBe(true);
    expect(options.proxy['/api']?.target).toBe('http://localhost:41000');
    expect(options.proxy['/hooks']?.target).toBe('http://localhost:41000');
  });

  it('A2: WEB_PORT inválida falha com o nome da variável', () => {
    expect(() => devServerOptions({ WEB_PORT: 'x' })).toThrow(/WEB_PORT/);
  });
});
