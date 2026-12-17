/**
 * Guarda contra URL inventada (passo 11 · 05, GUI-13): compara os hosts que o agente quer abrir com o
 * texto que a pessoa escreveu. Não bloqueia nada; só alimenta o aviso do cartão de aprovação.
 */

const URL_RE = /\bhttps?:\/\/[^\s'"<>`)\]]+/gi;

const normalizeHost = (host: string) =>
  host.toLowerCase().replace(/^www\./, '');

/** Hostnames das URLs http(s) do texto, minúsculos, sem `www.` inicial e sem repetição. */
export function extractHosts(text: string): string[] {
  const hosts: string[] = [];
  for (const match of text.match(URL_RE) ?? []) {
    try {
      const host = normalizeHost(new URL(match).hostname);
      if (host && !hosts.includes(host)) hosts.push(host);
    } catch {
      // URL malformada: não é um host que dê para conferir.
    }
  }
  return hosts;
}

/** Hosts que não aparecem em nenhuma das fontes (sem diferença de maiúsculas). */
export function unmentionedHosts(hosts: string[], sources: string[]): string[] {
  const haystack = sources.join('\n').toLowerCase();
  return hosts.filter((host) => !haystack.includes(normalizeHost(host)));
}

/** Aviso do cartão quando há host não citado; `null` quando todos foram citados. */
export function unmentionedWarning(hosts: string[]): string | null {
  return hosts.length
    ? `Endereço não informado pela pessoa: ${hosts.join(', ')}. Confira antes de aprovar.`
    : null;
}

/** Campo de texto de uma entrada de ferramenta, ou `''`. */
export function textField(input: unknown, key: string): string {
  if (input === null || typeof input !== 'object') return '';
  const value = (input as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : '';
}
