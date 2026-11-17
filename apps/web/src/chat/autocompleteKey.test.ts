import { describe, expect, it } from 'bun:test';
import { autocompleteKey } from './mention';

const base = { open: true, count: 3, active: 0 };
describe('teclado do autocomplete', () => {
  it('↓ avança e dá a volta', () => {
    expect(autocompleteKey({ ...base, key: 'ArrowDown' })).toEqual({
      kind: 'move',
      active: 1,
    });
    expect(autocompleteKey({ ...base, active: 2, key: 'ArrowDown' })).toEqual({
      kind: 'move',
      active: 0,
    });
  });
  it('↑ volta e dá a volta', () => {
    expect(autocompleteKey({ ...base, key: 'ArrowUp' })).toEqual({
      kind: 'move',
      active: 2,
    });
  });
  it('Esc fecha; Tab escolhe', () => {
    expect(autocompleteKey({ ...base, key: 'Escape' })).toEqual({
      kind: 'dismiss',
    });
    expect(autocompleteKey({ ...base, key: 'Tab' })).toEqual({ kind: 'pick' });
  });
  it('Enter não é tratado aqui (pressEnter decide); fechado ignora tudo', () => {
    expect(autocompleteKey({ ...base, key: 'Enter' })).toEqual({
      kind: 'none',
    });
    expect(autocompleteKey({ ...base, open: false, key: 'ArrowDown' })).toEqual(
      { kind: 'none' },
    );
  });
});
