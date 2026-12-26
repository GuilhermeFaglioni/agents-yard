/** Arquivos mínimos para os testes de anexos (só o cabeçalho que o servidor confere). */
const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(
    parts.map((p) =>
      typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p),
    ),
  );
const be = (n: number, size: number) =>
  Array.from({ length: size }, (_, i) => (n >> (8 * (size - 1 - i))) & 255);
const le = (n: number, size: number) => be(n, size).reverse();

export const samplePng = (width = 2, height = 3, extra = 0) =>
  bytes(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13],
    'IHDR',
    be(width, 4),
    be(height, 4),
    [8, 2, 0, 0, 0],
    new Array(extra).fill(0),
  );
export const sampleJpeg = (width = 2, height = 3) =>
  bytes(
    [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8],
    be(height, 2),
    be(width, 2),
    [1, 1, 0x11, 0],
  );
export const sampleGif = (width = 2, height = 3) =>
  bytes('GIF89a', le(width, 2), le(height, 2), [0, 0, 0]);
export const sampleWebp = (width = 2, height = 3) =>
  bytes(
    'RIFF',
    le(22, 4),
    'WEBPVP8X',
    le(10, 4),
    [0, 0, 0, 0],
    le(width - 1, 3),
    le(height - 1, 3),
  );
export const samplePdf = (encrypted = false, extra = 0) =>
  bytes(
    `%PDF-1.4\n${encrypted ? 'trailer << /Encrypt 5 0 R >>\n' : ''}`,
    new Array(extra).fill(32),
    '%%EOF',
  );
