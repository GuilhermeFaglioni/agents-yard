import type { ReactNode } from 'react';

export type TagTone = 'accent' | 'ok' | 'warn' | 'info' | 'danger';

/** Selo (README §6): acento = origem; info = andamento; warn = aguardando; ok = concluída; danger = falha. */
export function Tag({
  tone = 'accent',
  children,
  ...rest
}: {
  tone?: TagTone;
  children: ReactNode;
} & React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={`ay-tag ${tone}`} {...rest}>
      {children}
    </span>
  );
}
