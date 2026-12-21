/** GUI-62: contratos de `/api/orgs/:orgId/whatsapp/inbox*` (caixa de atendimento). */
import type { WhatsappConversationDTO } from '../whatsapp/types';

export type InboxStatus = 'open' | 'waiting' | 'resolved';
export type InboxFilter = 'open' | 'waiting' | 'resolved' | 'mine' | 'overdue';
export type InboxAssignee =
  | { kind: 'member'; memberId: string; name: string }
  | { kind: 'agent'; agentId: string; name: string };
export type InboxItemDTO = WhatsappConversationDTO & {
  inbox: {
    status: InboxStatus;
    assignee: InboxAssignee | null;
    responseDueAt: string | null;
    overdue: boolean;
    tags: string[];
    openedAt: string | null;
    firstResponseAt: string | null;
    resolvedAt: string | null;
    summary: string | null;
    noteCount: number;
  };
};
export type InboxListDTO = {
  items: InboxItemDTO[];
  isOwner: boolean;
  memberId: string;
  responseSlaMinutes: number | null;
};
export type InboxMetricsDTO = {
  days: number;
  firstResponseAvgMs: number | null;
  firstResponseMedianMs: number | null;
  responded: number;
  resolved: number;
  resolvedByAgent: number;
  agentResolutionRate: number | null;
  open: number;
  waiting: number;
  overdue: number;
};
export type InboxNoteDTO = {
  id: string;
  conversationId: string;
  memberId: string | null;
  authorName: string | null;
  body: string;
  createdAt: string;
};
export type InboxMemberDTO = { id: string; name: string; role: string };
export type InboxPatch = {
  status?: InboxStatus;
  assignee?:
    | null
    | { kind: 'member'; memberId: string }
    | { kind: 'agent'; agentId: string };
  tags?: string[];
  lang?: string;
};

export interface InboxApi {
  /** 400 `invalid_filter`. O membro que não é dono só recebe as conversas dele. */
  list(orgId: string, filter: InboxFilter): Promise<InboxListDTO>;
  /** Só o dono (403). */
  metrics(orgId: string, days?: number): Promise<InboxMetricsDTO>;
  /** Só o dono (403). */
  members(orgId: string): Promise<InboxMemberDTO[]>;
  /** 400 `invalid_status` | `invalid_assignee` | `invalid_tags`; 403 `forbidden`. */
  update(
    orgId: string,
    conversationId: string,
    patch: InboxPatch,
  ): Promise<InboxItemDTO>;
  notes(orgId: string, conversationId: string): Promise<InboxNoteDTO[]>;
  /** 400 `invalid_note`. */
  addNote(
    orgId: string,
    conversationId: string,
    body: string,
  ): Promise<InboxNoteDTO>;
  deleteNote(
    orgId: string,
    conversationId: string,
    noteId: string,
  ): Promise<void>;
  /** Só o dono (403); 400 fora de 1 a 10080. */
  setResponseSla(orgId: string, minutes: number): Promise<void>;
}
