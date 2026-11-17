import type { ChannelPatch } from '../chat/api';

type Person = { id: string; name: string };

/** Tópico: só gera PATCH se o usuário editou (`draft` ≠ null) e o valor difere do atual. */
export const topicPatch = (
  draft: string | null,
  current: string,
): ChannelPatch | null =>
  draft !== null && draft !== current ? { topic: draft } : null;

export const chiefPatch = (value: string): ChannelPatch => ({
  chiefAgentId: value || null,
});

export const alwaysReplyPatch = (current: boolean): ChannelPatch => ({
  agentsAlwaysReply: !current,
});

/** Pessoas da org que ainda não são membros do canal. */
export const peopleToAdd = (orgPeople: Person[], members: Person[]): Person[] =>
  orgPeople.filter((p) => !members.some((m) => m.id === p.id));
