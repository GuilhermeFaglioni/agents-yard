import type { FileRoot } from '../chat/types';

// stub: implementado no commit feat
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const rootParam = (_r: FileRoot): string => '';
export const parseRootParam = (_s: string | undefined): FileRoot | null => null;
export const joinPath = (_a: string, _b: string): string => '';
export const parentPath = (_p: string): string => '';
export const baseName = (_p: string): string => '';
export const isReadOnlyPath = (_p: string): boolean => false;
export type PreviewKind = 'markdown' | 'image' | 'text' | 'binary';
export const previewKind = (_n: string): PreviewKind => 'binary';
export const imageMime = (_n: string): string => '';
export type LinkPart = { text: string } | { path: string; text: string };
export const splitWorkspacePaths = (_t: string): LinkPart[] => [];
export const decodeBase64 = (_b: string): Uint8Array => new Uint8Array();
export const encodeBase64 = (_b: Uint8Array): string => '';
export const decodeUtf8 = (_b: string): string => '';
