function hue(seed: string) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

/** Pessoa: círculo com a inicial (design-system §8). */
export function PersonAvatar({
  id,
  name,
  small = false,
}: {
  id: string;
  name: string;
  small?: boolean;
}) {
  return (
    <span
      className={small ? 'ay-person sm' : 'ay-person'}
      style={{ '--h': hue(id) } as React.CSSProperties}
      role="img"
      aria-label={name}
    >
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}
