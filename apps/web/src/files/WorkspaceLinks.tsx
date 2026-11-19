import { createContext, Fragment, type ReactNode, useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { splitWorkspacePaths } from './model';

/** Abre um arquivo do workspace no painel de Arquivos (a página provê; sem ela o link navega normalmente). */
export const FileLinkContext = createContext<((path: string) => void) | null>(
  null,
);

export const fileHref = (path: string) =>
  `/files?root=workspace&file=${encodeURIComponent(path)}`;

export function FileLink({ path, text }: { path: string; text: string }) {
  const { t } = useTranslation();
  const open = useContext(FileLinkContext);
  return (
    <a
      className="ay-filelink"
      href={fileHref(path)}
      title={t('filesOpenLink')}
      onClick={(e) => {
        if (!open || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0)
          return;
        e.preventDefault();
        open(path);
      }}
    >
      {text}
    </a>
  );
}

/** Texto com caminhos do workspace convertidos em links; o resto passa por `render`. */
export function linkifyPaths(
  text: string,
  render: (plain: string) => ReactNode,
): ReactNode {
  const parts = splitWorkspacePaths(text);
  if (parts.length === 1 && !('path' in (parts[0] as object)))
    return render(text);
  return parts.map((p, i) =>
    'path' in p ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: partes estáticas do texto
      <FileLink key={i} path={p.path} text={p.text} />
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: partes estáticas do texto
      <Fragment key={i}>{render(p.text)}</Fragment>
    ),
  );
}
