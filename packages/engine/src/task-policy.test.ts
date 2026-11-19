import { expect, it } from 'bun:test';
import { chooseTaskVerifier, reviewCycleStatus } from './task-policy';

it('uses a verifier outside the assignee, creator, and team leader chain', () => {
  expect(
    chooseTaskVerifier({
      candidates: ['assignee', 'creator', 'leader', 'independent'],
      assigneeId: 'assignee',
      creatorId: 'creator',
      teamLeaderId: 'leader',
    }),
  ).toBe('independent');
});

it('falls back to human review and preserves an explicit human choice', () => {
  expect(
    chooseTaskVerifier({
      candidates: ['assignee', 'creator'],
      assigneeId: 'assignee',
      creatorId: 'creator',
    }),
  ).toBeNull();
  expect(
    chooseTaskVerifier({
      candidates: ['assignee', 'creator'],
      assigneeId: 'assignee',
      creatorId: 'creator',
      explicitVerifierId: 'creator',
    }),
  ).toBe('creator');
});

it('keeps an independent verifier picked by an agent and overrides an on-chain choice', () => {
  const base = {
    candidates: ['assignee', 'creator', 'leader', 'independent', 'requested'],
    assigneeId: 'assignee',
    creatorId: 'creator',
    teamLeaderId: 'leader',
  };
  expect(
    chooseTaskVerifier({ ...base, requestedVerifierId: 'requested' }),
  ).toBe('requested');
  expect(chooseTaskVerifier({ ...base, requestedVerifierId: 'leader' })).toBe(
    'independent',
  );
});

it('keeps a review rejection open for fixes and blocks after three rounds', () => {
  expect(reviewCycleStatus(1)).toBe('fixes_required');
  expect(reviewCycleStatus(2)).toBe('fixes_required');
  expect(reviewCycleStatus(3)).toBe('fixes_required');
  expect(reviewCycleStatus(4)).toBe('human_decision');
});
