import { Fragment } from 'react';

/** Resumo da etapa "Revisar" dos assistentes: pares rótulo/valor numa lista de definição. */
export function ReviewRows({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="ay-review">
      {rows.map(([k, v], i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: linhas fixas, sem reordenação
        <Fragment key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
