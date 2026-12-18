import { describe, expect, it } from 'bun:test';
import { mapContainPoint } from './screenCoords';

const box = { left: 10, top: 20, width: 800, height: 500 }; // 16:10

describe('mapContainPoint', () => {
  it('sem faixas: mapeia proporcionalmente', () => {
    expect(
      mapContainPoint(box, { width: 1600, height: 1000 }, 410, 270),
    ).toEqual({ x: 800, y: 500 });
  });
  it('quadro mais largo: faixas em cima e embaixo', () => {
    // 1600x800 em 800x500 => escala 0.5, conteúdo 800x400, offset y 50
    const f = { width: 1600, height: 800 };
    expect(mapContainPoint(box, f, 10 + 400, 20 + 250)).toEqual({
      x: 800,
      y: 400,
    });
    expect(mapContainPoint(box, f, 410, 20 + 10)).toBeNull();
    expect(mapContainPoint(box, f, 410, 20 + 495)).toBeNull();
  });
  it('quadro mais estreito: faixas nas laterais', () => {
    // 500x500 em 800x500 => escala 1, offset x 150
    const f = { width: 500, height: 500 };
    expect(mapContainPoint(box, f, 10 + 150, 20)).toEqual({ x: 0, y: 0 });
    expect(mapContainPoint(box, f, 10 + 100, 270)).toBeNull();
  });
  it('caixa ou quadro vazio: null', () => {
    expect(
      mapContainPoint({ ...box, width: 0 }, { width: 10, height: 10 }, 0, 0),
    ).toBeNull();
    expect(mapContainPoint(box, { width: 0, height: 10 }, 0, 0)).toBeNull();
  });
});
