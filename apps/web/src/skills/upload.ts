/** Arquivos de sistema que o navegador inclui ao escolher uma pasta e que não são da skill. */
const SYSTEM_FILES = new Set(['.DS_Store', 'Thumbs.db']);

/**
 * Pasta escolhida no navegador (`webkitRelativePath` = `pasta/SKILL.md`) → caminhos relativos à raiz da skill,
 * como a API espera (`SKILL.md` na raiz). A validação de verdade (traversal, tipos, limites) é do servidor.
 */
export function skillDirectoryEntries(
  files: File[],
): { path: string; file: File }[] {
  return files
    .filter((f) => !SYSTEM_FILES.has(f.name))
    .map((file) => {
      const rel =
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
        file.name;
      const parts = rel.split('/');
      return { path: parts.length > 1 ? parts.slice(1).join('/') : rel, file };
    });
}
