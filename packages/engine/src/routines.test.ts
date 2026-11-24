import { describe, expect, it } from 'bun:test';
import { nextCronOccurrence, presetCron } from './routines';

describe('routines schedules', () => {
  it('A1: converts presets into explicit five-field cron expressions', () => {
    expect(presetCron({ kind: 'daily', hour: 9, minute: 5 })).toBe('5 9 * * *');
    expect(presetCron({ kind: 'weekdays', hour: 9, minute: 0 })).toBe('0 9 * * 1-5');
    expect(presetCron({ kind: 'weekly', dayOfWeek: 1, hour: 9, minute: 0 })).toBe('0 9 * * 1');
  });

  it('A1: keeps the selected wall-clock time across daylight saving changes', () => {
    expect(
      nextCronOccurrence('0 9 * * *', 'America/New_York', new Date('2024-03-09T15:00:00.000Z')),
    ).toEqual(new Date('2024-03-10T13:00:00.000Z'));
    expect(
      nextCronOccurrence('0 9 * * *', 'America/New_York', new Date('2024-11-02T15:00:00.000Z')),
    ).toEqual(new Date('2024-11-03T14:00:00.000Z'));
  });

  it('A1: rejects invalid cron expressions and unknown IANA zones', () => {
    expect(() => nextCronOccurrence('0 9 * *', 'UTC', new Date())).toThrow();
    expect(() => nextCronOccurrence('0 9 * * *', 'Mars/Olympus', new Date())).toThrow();
  });
});
