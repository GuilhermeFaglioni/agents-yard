import type { CSSProperties } from 'react';

/** Placeholder de carregamento (shimmer); decorativo para leitores de tela. */
export function Skeleton({
  width,
  height,
  radius,
  className = '',
}: {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  className?: string;
}) {
  const style: CSSProperties = {};
  if (width !== undefined) style.width = width;
  if (height !== undefined) style.height = height;
  if (radius !== undefined) style.borderRadius = radius;
  return (
    <span
      aria-hidden="true"
      className={`ay-skel ${className}`.trim()}
      style={style}
    />
  );
}
