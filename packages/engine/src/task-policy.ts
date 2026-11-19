export function chooseTaskVerifier(input: {
  candidates: string[];
  assigneeId: string;
  creatorId: string | null;
  teamLeaderId?: string | null;
  teamLeaderIds?: string[];
  requestedVerifierId?: string;
  explicitVerifierId?: string;
}): string | null {
  const excluded = new Set(
    [
      input.assigneeId,
      input.creatorId,
      input.teamLeaderId,
      ...(input.teamLeaderIds ?? []),
    ].filter((id): id is string => Boolean(id)),
  );
  if (input.explicitVerifierId) return input.explicitVerifierId;
  if (input.requestedVerifierId && !excluded.has(input.requestedVerifierId))
    return input.requestedVerifierId;
  return input.candidates.find((id) => !excluded.has(id)) ?? null;
}

export function reviewCycleStatus(
  round: number,
): 'fixes_required' | 'human_decision' {
  return round > 3 ? 'human_decision' : 'fixes_required';
}
