import { ArrowLeft, ArrowRight, RotateCw } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ScreenInput, ScreenTab } from '../screen/types';

const KNOWN_ERRORS = new Set([
  'domain_not_allowed',
  'invalid_url',
  'tab_not_found',
  'last_tab',
  'tab_limit',
]);

/**
 * Faixa de abas e barra de endereço do navegador do agente (passo 10 · fatia 05, R6/R7, wireframe 11).
 * Título e URL vêm da web: entram só como texto (React escapa), nunca como HTML nem como link.
 * Só quem controla (`editable`) navega; os demais veem a barra em modo leitura.
 * O teclado digitado aqui fica no campo: nunca vira `screen.input` de tecla para a página.
 */
export function BrowserNav({
  agentName,
  tabs,
  editable,
  error,
  onNav,
  onDismiss,
}: {
  agentName: string;
  tabs: ScreenTab[];
  editable: boolean;
  error: string | null;
  onNav(input: ScreenInput): void;
  onDismiss(): void;
}) {
  const { t } = useTranslation();
  const errId = useId();
  const active = tabs.find((x) => x.active) ?? tabs[0];
  const activeUrl = active?.url ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? activeUrl;
  const bad = error === 'domain_not_allowed' || error === 'invalid_url';
  const nav = (navAction: NonNullable<ScreenInput['navAction']>) =>
    onNav({ kind: 'nav', navAction });

  // a aba ativa mudou de endereço: o campo volta a mostrá-lo
  // biome-ignore lint/correctness/useExhaustiveDependencies: `activeUrl` é o gatilho
  useEffect(() => setDraft(null), [activeUrl]);
  // erro dispensado ou ação bem-sucedida: some a tentativa que ficou no campo
  useEffect(() => {
    if (!error) setDraft(null);
  }, [error]);

  const off = !editable;
  return (
    // biome-ignore lint/a11y/useSemanticElements: fieldset traria borda e layout próprios; o grupo só rotula a barra
    <div
      className={`ay-navw${editable ? '' : ' ro'}`}
      role="group"
      aria-label={t('scrNavGroup', { name: agentName })}
    >
      <div className="ay-tabstrip" role="tablist" aria-label={t('scrNavTabs')}>
        {tabs.map((tab) => {
          const label = tab.title || tab.url;
          return (
            <div key={tab.id} className={`ay-btab${tab.active ? ' on' : ''}`}>
              <button
                type="button"
                role="tab"
                className="tl"
                aria-selected={tab.active}
                disabled={off}
                title={label}
                onClick={() =>
                  onNav({
                    kind: 'nav',
                    navAction: 'tab_activate',
                    tabId: tab.id,
                  })
                }
              >
                <span className="tt">{label}</span>
              </button>
              <button
                type="button"
                className="x"
                aria-label={t('scrNavCloseTab', { title: label })}
                disabled={off}
                onClick={() =>
                  onNav({ kind: 'nav', navAction: 'tab_close', tabId: tab.id })
                }
              >
                ×
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="ay-navbtn ay-tabnew"
          aria-label={t('scrNavNewTab')}
          disabled={off}
          onClick={() => onNav({ kind: 'nav', navAction: 'tab_new' })}
        >
          +
        </button>
      </div>
      <div className="ay-addr">
        <button
          type="button"
          className="ay-navbtn"
          aria-label={t('scrNavBack')}
          disabled={off}
          onClick={() => nav('back')}
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="ay-navbtn"
          aria-label={t('scrNavForward')}
          disabled={off}
          onClick={() => nav('forward')}
        >
          <ArrowRight size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="ay-navbtn"
          aria-label={t('scrNavReload')}
          disabled={off}
          onClick={() => nav('reload')}
        >
          <RotateCw size={16} aria-hidden="true" />
        </button>
        <input
          className={`ay-addr-in${bad ? ' bad' : ''}`}
          aria-label={t('scrNavAddress')}
          aria-invalid={bad || undefined}
          aria-describedby={bad ? errId : undefined}
          readOnly={off}
          aria-readonly={off || undefined}
          value={value}
          title={value || undefined}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // o que se digita aqui nunca sobe para a área da página
            e.stopPropagation();
            if (e.key !== 'Enter' || off || e.nativeEvent.isComposing) return;
            e.preventDefault();
            const url = value.trim();
            if (url) onNav({ kind: 'nav', navAction: 'goto', url });
          }}
        />
        {off && <span className="ay-tag muted">{t('scrNavReadOnly')}</span>}
      </div>
      {error && (
        <div className="ay-navErr" id={errId} role="alert">
          <span>
            {t(
              KNOWN_ERRORS.has(error) ? `scrNavErr_${error}` : 'scrErr_failed',
            )}
          </span>
          <button
            type="button"
            className="ay-navbtn sm"
            aria-label={t('scrNavDismiss')}
            onClick={onDismiss}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
