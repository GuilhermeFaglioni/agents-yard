import { useEffect, useReducer } from 'react';

// Passo 15 · 03 (docs/specs/passo-15/03-logo-e-anexos.md). Os limites são os mesmos do servidor
// (packages/engine/src/attachments.ts).
export const MAX_ATTACHMENTS = 5;
export const MAX_TOTAL_BYTES = 15 * 1024 * 1024;
export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 3_932_160;
export const MAX_IMAGE_SIDE = 2000;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

export type AttachmentProblem =
  | 'type'
  | 'unreadable'
  | 'pdfSize'
  | 'count'
  | 'total';
export class AttachmentProblemError extends Error {
  constructor(public readonly code: AttachmentProblem) {
    super(code);
  }
}
/** Arquivo pronto para enviar; `url` é a prévia local da imagem. */
export type ReadyAttachment = {
  file: File;
  kind: 'image' | 'pdf';
  url?: string;
};
export type DraftAttachment = {
  key: string;
  source: File;
  ready?: ReadyAttachment;
  error?: AttachmentProblem;
};

export type ImageCodec = {
  decode(file: Blob): Promise<ImageBitmap>;
  encode(
    image: ImageBitmap,
    width: number,
    height: number,
    type: string,
  ): Promise<Blob>;
};
const browserCodec: ImageCodec = {
  decode: (file) => createImageBitmap(file),
  encode: (image, width, height, type) =>
    new Promise((resolve, reject) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return reject(new Error('canvas'));
      if (type === 'image/jpeg') {
        // JPEG não tem transparência: sem isto o fundo sai preto
        context.fillStyle = '#fff';
        context.fillRect(0, 0, width, height);
      }
      context.drawImage(image, 0, 0, width, height);
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('encode'))),
        type,
        0.88,
      );
    }),
};

export const isPdf = (file: File) =>
  file.type === 'application/pdf' || (!file.type && /\.pdf$/i.test(file.name));

/** Confere o arquivo e, se for imagem grande ou de formato não aceito, reduz e converte. */
export async function prepareFile(
  file: File,
  codec: ImageCodec = browserCodec,
): Promise<File> {
  if (isPdf(file)) {
    if (file.size > MAX_PDF_BYTES) throw new AttachmentProblemError('pdfSize');
    return file;
  }
  if (!file.type.startsWith('image/')) throw new AttachmentProblemError('type');
  let image: ImageBitmap;
  try {
    image = await codec.decode(file);
  } catch {
    throw new AttachmentProblemError('unreadable');
  }
  try {
    const scale = Math.min(
      1,
      MAX_IMAGE_SIDE / Math.max(image.width, image.height),
    );
    const known = IMAGE_TYPES.includes(file.type);
    if (known && scale === 1 && file.size <= MAX_IMAGE_BYTES) return file;
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const stem = file.name.replace(/\.[^.]*$/, '') || 'imagem';
    // PNG preserva texto de captura de tela e transparência; se ficar pesado, JPEG
    if (known && file.type !== 'image/jpeg') {
      const png = await codec.encode(image, width, height, 'image/png');
      if (png.size <= MAX_IMAGE_BYTES)
        return new File([png], `${stem}.png`, { type: 'image/png' });
    }
    const jpeg = await codec.encode(image, width, height, 'image/jpeg');
    return new File([jpeg], `${stem}.jpg`, { type: 'image/jpeg' });
  } catch {
    throw new AttachmentProblemError('unreadable');
  } finally {
    image.close();
  }
}

/** Junta arquivos às fichas; os que passam de cinco entram com erro, para a pessoa ver. */
export function addDrafts(
  current: DraftAttachment[],
  files: File[],
): DraftAttachment[] {
  let used = current.filter((d) => !d.error).length;
  return [
    ...current,
    ...files.map((source): DraftAttachment => {
      const key = crypto.randomUUID();
      if (used >= MAX_ATTACHMENTS) return { key, source, error: 'count' };
      used += 1;
      return { key, source };
    }),
  ];
}

/** Marca com erro o que passa do total, na ordem das fichas. */
const checkTotal = (list: DraftAttachment[]): DraftAttachment[] => {
  let total = 0;
  return list.map((draft) => {
    if (!draft.ready) return draft;
    if (total + draft.ready.file.size > MAX_TOTAL_BYTES)
      return draft.error ? draft : { ...draft, error: 'total' };
    total += draft.ready.file.size;
    if (draft.error !== 'total') return draft;
    const { error: _error, ...fits } = draft;
    return fits;
  });
};

const release = (draft: DraftAttachment) => {
  if (draft.ready?.url) URL.revokeObjectURL(draft.ready.url);
};

/** Fichas por canal: sobrevivem à troca de canal, como o rascunho do texto. */
const drafts = new Map<string, DraftAttachment[]>();
const watchers = new Set<() => void>();
const update = (
  channelId: string,
  change: (list: DraftAttachment[]) => DraftAttachment[],
) => {
  drafts.set(channelId, checkTotal(change(drafts.get(channelId) ?? [])));
  for (const notify of watchers) notify();
};

async function prepare(channelId: string, { key, source }: DraftAttachment) {
  let result: Pick<DraftAttachment, 'ready' | 'error'>;
  try {
    const file = await prepareFile(source);
    result = {
      ready: isPdf(file)
        ? { file, kind: 'pdf' }
        : { file, kind: 'image', url: URL.createObjectURL(file) },
    };
  } catch (error) {
    result = {
      error:
        error instanceof AttachmentProblemError ? error.code : 'unreadable',
    };
  }
  // removida enquanto preparava: a prévia não fica presa na memória
  if (!drafts.get(channelId)?.some((d) => d.key === key)) {
    release({ key, source, ...result });
    return;
  }
  update(channelId, (list) =>
    list.map((d) => (d.key === key ? { ...d, ...result } : d)),
  );
}

export function useDraftAttachments(channelId: string) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    watchers.add(refresh);
    return () => {
      watchers.delete(refresh);
    };
  }, []);
  const list = drafts.get(channelId) ?? [];
  return {
    list,
    preparing: list.some((d) => !d.ready && !d.error),
    ready: list.flatMap((d) => (d.ready && !d.error ? [d.ready] : [])),
    add(files: File[]) {
      if (!files.length) return;
      const before = list.length;
      const next = addDrafts(list, files);
      update(channelId, () => next);
      for (const draft of next.slice(before))
        if (!draft.error) void prepare(channelId, draft);
    },
    remove(key: string) {
      for (const draft of list) if (draft.key === key) release(draft);
      update(channelId, (current) => current.filter((d) => d.key !== key));
    },
    /** Depois de enviar: as prévias dos prontos passam para a mensagem, que as libera. */
    clear() {
      for (const draft of list) if (draft.error) release(draft);
      update(channelId, () => []);
    },
  };
}
