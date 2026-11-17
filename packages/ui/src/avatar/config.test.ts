import { describe, expect, it } from 'bun:test';
import { defaultAvatarConfig } from './config';

describe('defaultAvatarConfig', () => {
  it('A1: é estável entre chamadas com o mesmo seed', () => {
    expect(defaultAvatarConfig('abc')).toEqual(defaultAvatarConfig('abc'));
  });

  it('A1: seeds diferentes dão configs diferentes', () => {
    expect(defaultAvatarConfig('abc')).not.toEqual(defaultAvatarConfig('xyz'));
    expect(defaultAvatarConfig('agent-1')).not.toEqual(
      defaultAvatarConfig('agent-2'),
    );
  });
});
