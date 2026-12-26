import { crc32, deflateSync } from 'node:zlib';

/** Arquivos mínimos, mas completos, para os testes de anexos. */
const bytes = (...parts: (string | number[] | Uint8Array)[]) =>
  Buffer.concat(
    parts.map((p) =>
      typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p),
    ),
  );
const be = (n: number, size: number) =>
  Array.from({ length: size }, (_, i) => (n >>> (8 * (size - 1 - i))) & 255);
const le = (n: number, size: number) => be(n, size).reverse();
const pngChunk = (type: string, data: Uint8Array) => {
  const body = bytes(type, data);
  return bytes(be(data.byteLength, 4), body, be(crc32(body), 4));
};

export const samplePng = (width = 2, height = 3, extra = 0) =>
  bytes(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    pngChunk('IHDR', bytes(be(width, 4), be(height, 4), [8, 0, 0, 0, 0])),
    ...(extra ? [pngChunk('teSt', new Uint8Array(extra))] : []),
    pngChunk('IDAT', deflateSync(new Uint8Array((width + 1) * height))),
    pngChunk('IEND', new Uint8Array()),
  );
export const sampleJpeg = (width = 2, height = 3) =>
  bytes(
    [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8],
    be(height, 2),
    be(width, 2),
    [1, 1, 0x11, 0],
    [0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x2a, 0xff, 0xd9],
  );
export const sampleGif = (width = 2, height = 3) =>
  bytes(
    'GIF89a',
    le(width, 2),
    le(height, 2),
    [0x80, 0, 0, 0, 0, 0, 255, 255, 255],
    [0x21, 0xf9, 4, 0, 0, 0, 0, 0],
    [0x2c, 0, 0, 0, 0],
    le(width, 2),
    le(height, 2),
    [0, 2, 2, 0x44, 1, 0, 0x3b],
  );
export const sampleWebp = (width = 2, height = 3) =>
  bytes(
    'RIFF',
    le(36, 4),
    'WEBPVP8X',
    le(10, 4),
    [0, 0, 0, 0],
    le(width - 1, 3),
    le(height - 1, 3),
    'VP8L',
    le(5, 4),
    [0x2f, 0, 0, 0, 0, 0],
  );
export const samplePdf = (encrypted = false, extra = 0) =>
  bytes(
    '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n',
    new Uint8Array(extra).fill(32),
    `trailer\n<< /Root 1 0 R ${encrypted ? '/Encrypt 5 0 R ' : ''}>>\nstartxref\n0\n%%EOF`,
  );
