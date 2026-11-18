import '../testDom';
import { beforeEach, describe, expect, it } from 'bun:test';
import {
  panelOpenKey,
  panelTabKey,
  readBool,
  readString,
  writeBool,
  writeString,
} from './prefs';

beforeEach(() => localStorage.clear());

describe('preferências de layout', () => {
  it('A3: painel aberto/fechado é lembrado por usuário', () => {
    expect(readBool(panelOpenKey('u1'), true)).toBe(true);
    writeBool(panelOpenKey('u1'), false);
    expect(readBool(panelOpenKey('u1'), true)).toBe(false);
    expect(readBool(panelOpenKey('u2'), true)).toBe(true);
  });
  it('aba do painel por página', () => {
    writeString(panelTabKey('u1', 'canal'), 'membros');
    expect(readString(panelTabKey('u1', 'canal'))).toBe('membros');
    expect(readString(panelTabKey('u1', 'tasks'))).toBeNull();
  });
  it('armazenamento quebrado cai no padrão sem lançar', () => {
    const get = Storage.prototype.getItem;
    const set = Storage.prototype.setItem;
    Storage.prototype.getItem = () => {
      throw new Error('bloqueado');
    };
    Storage.prototype.setItem = () => {
      throw new Error('bloqueado');
    };
    try {
      expect(readBool('x', true)).toBe(true);
      expect(() => writeBool('x', false)).not.toThrow();
    } finally {
      Storage.prototype.getItem = get;
      Storage.prototype.setItem = set;
    }
  });
});
