export type Box = { left: number; top: number; width: number; height: number };

/** Mapeia um ponto da tela para coordenadas do quadro, considerando
 * `object-fit: contain` (conteúdo centralizado, com faixas). Null nas faixas. */
export function mapContainPoint(
  box: Box,
  frame: { width: number; height: number },
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  if (!box.width || !box.height || !frame.width || !frame.height) return null;
  const scale = Math.min(box.width / frame.width, box.height / frame.height);
  const w = frame.width * scale;
  const h = frame.height * scale;
  const px = clientX - box.left - (box.width - w) / 2;
  const py = clientY - box.top - (box.height - h) / 2;
  if (px < 0 || py < 0 || px > w || py > h) return null;
  return { x: Math.round(px / scale), y: Math.round(py / scale) };
}
