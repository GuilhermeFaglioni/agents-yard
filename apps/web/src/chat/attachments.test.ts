import { describe, expect, it } from 'bun:test';
import { fetchApi } from './api';
import {
  addDrafts,
  type DraftAttachment,
  type ImageCodec,
  MAX_IMAGE_BYTES,
  prepareFile,
} from './attachments';

// Passo 15 · 03 (docs/specs/passo-15/03-logo-e-anexos.md)
const file = (name: string, type: string, size = 10) =>
  new File([new Uint8Array(size)], name, { type });
const codec = (
  width: number,
  height: number,
  encode: (type: string) => number = () => 100,
) => {
  const calls: [string, number, number][] = [];
  const fake: ImageCodec = {
    decode: async () => ({ width, height, close() {} }) as ImageBitmap,
    encode: async (_b, w, h, type) => {
      calls.push([type, w, h]);
      return new Blob([new Uint8Array(encode(type))], { type });
    },
  };
  return { fake, calls };
};
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string }) => e.code,
  );

describe('preparo do arquivo', () => {
  it('A10: imagem dentro do limite vai como está', async () => {
    const { fake, calls } = codec(800, 600);
    const png = file('a.png', 'image/png');
    expect(await prepareFile(png, fake)).toBe(png);
    expect(calls).toEqual([]);
  });

  it('A10: imagem grande é reduzida para 2000 px mantendo a proporção e o tipo', async () => {
    const { fake, calls } = codec(4000, 3000);
    const out = await prepareFile(file('foto.jpg', 'image/jpeg'), fake);
    expect(calls).toEqual([['image/jpeg', 2000, 1500]]);
    expect([out.name, out.type]).toEqual(['foto.jpg', 'image/jpeg']);
  });

  it('A10: PNG que segue pesado e formato estranho viram JPEG', async () => {
    const heavy = codec(3000, 100, (type) =>
      type === 'image/png' ? MAX_IMAGE_BYTES + 1 : 100,
    );
    const out = await prepareFile(file('tela.png', 'image/png'), heavy.fake);
    expect([out.name, out.type]).toEqual(['tela.jpg', 'image/jpeg']);
    const heic = await prepareFile(
      file('IMG_1.HEIC', 'image/heic'),
      codec(100, 100).fake,
    );
    expect([heic.name, heic.type]).toEqual(['IMG_1.jpg', 'image/jpeg']);
  });

  it('A10: recusa vídeo, imagem ilegível e PDF acima de 10 MB', async () => {
    const { fake } = codec(1, 1);
    expect(await code(prepareFile(file('v.mp4', 'video/mp4'), fake))).toBe(
      'type',
    );
    const broken: ImageCodec = {
      ...fake,
      decode: async () => {
        throw new Error('x');
      },
    };
    expect(await code(prepareFile(file('a.png', 'image/png'), broken))).toBe(
      'unreadable',
    );
    const pdf = (size: number) => file('a.pdf', 'application/pdf', size);
    expect(await code(prepareFile(pdf(10 * 1024 * 1024 + 1), fake))).toBe(
      'pdfSize',
    );
    expect(await code(prepareFile(pdf(10), fake))).toBe('ok');
    // o Windows às vezes não informa o tipo
    expect(await code(prepareFile(file('a.PDF', ''), fake))).toBe('ok');
  });
});

it('A10: do sexto arquivo em diante, a ficha entra com erro', () => {
  const files = Array.from({ length: 7 }, (_, i) =>
    file(`${i}.pdf`, 'application/pdf'),
  );
  const list = addDrafts([], files);
  expect(list.map((d: DraftAttachment) => d.error ?? null)).toEqual([
    null,
    null,
    null,
    null,
    null,
    'count',
    'count',
  ]);
  // ficha com erro não ocupa vaga
  expect(addDrafts(list.slice(4), files.slice(0, 1)).at(-1)?.error).toBe(
    undefined,
  );
});

it('A11: a API manda multipart só quando há arquivos', async () => {
  const original = globalThis.fetch;
  const calls: RequestInit[] = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    calls.push(init ?? {});
    return Response.json({ message: {}, runs: [] });
  }) as unknown as typeof fetch;
  try {
    await fetchApi.post('o1', 'c1', { body: 'oi', clientId: 'k' });
    await fetchApi.post('o1', 'c1', {
      body: '',
      clientId: 'k',
      files: [file('a.png', 'image/png'), file('b.pdf', 'application/pdf')],
    });
  } finally {
    globalThis.fetch = original;
  }
  expect(calls[0]?.body).toBe('{"body":"oi","clientId":"k"}');
  const form = calls[1]?.body as FormData;
  // o navegador escolhe o separador: o content-type não pode ser fixado
  expect(calls[1]?.headers).toBeUndefined();
  expect(form.get('clientId')).toBe('k');
  expect(form.getAll('files').map((f) => (f as File).name)).toEqual([
    'a.png',
    'b.pdf',
  ]);
});
