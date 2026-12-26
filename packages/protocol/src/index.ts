export type * from './generated';
export type BrainEvent =
  | import('./generated').Event['event']
  | { type: 'done'; text: string; sessionId: string | null }
  | {
      type: 'error';
      code: import('./generated').BrainErrorCode;
      message: string;
      retryable: boolean;
    };
export const PROTOCOL_VERSION = 13;
export type { ParsedSkillMarkdown } from './skill-markdown';
export { parseSkillMarkdown } from './skill-markdown';
export * from './workflow';
export * from './workflow-diff';
