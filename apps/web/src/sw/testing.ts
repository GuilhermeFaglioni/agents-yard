/** Falsos do ambiente do service worker para `bun test` (spec passo-12/16). */
import type { CacheLike, CacheStorageLike } from './cache';

export class FakeCache implements CacheLike {
  entries = new Map<string, Response>();
  async match(key: string) {
    return this.entries.get(key)?.clone();
  }
  async put(key: string, response: Response) {
    this.entries.delete(key);
    this.entries.set(key, response);
  }
  async addAll(urls: string[]) {
    for (const u of urls) this.entries.set(u, new Response(`body of ${u}`));
  }
  async keys() {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
  async delete(key: string | Request) {
    return this.entries.delete(typeof key === 'string' ? key : key.url);
  }
}

export class FakeCacheStorage implements CacheStorageLike {
  stores = new Map<string, FakeCache>();
  async open(name: string) {
    let c = this.stores.get(name);
    if (!c) {
      c = new FakeCache();
      this.stores.set(name, c);
    }
    return c;
  }
  async keys() {
    return [...this.stores.keys()];
  }
  async delete(name: string) {
    return this.stores.delete(name);
  }
}

export const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
