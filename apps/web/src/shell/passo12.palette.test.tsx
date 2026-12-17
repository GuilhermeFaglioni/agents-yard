import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { highlight } from './CommandPalette';

// docs/specs/passo-12/11-paleta-de-comandos.md (GUI-26)

const { cleanup, render } = await import('@testing-library/react');
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('pt-BR');
  await new Promise((r) => setTimeout(r, 5));
});
const wrap = (el: React.ReactElement) => (
  <I18nextProvider i18n={i18n}>{el}</I18nextProvider>
);
const marks = (el: HTMLElement) =>
  [...el.querySelectorAll('mark')].map((m) => m.textContent);

describe('highlight (A5)', () => {
  it('A5: marca todas as ocorrências sem diferenciar maiúsculas e ignora # e @ iniciais', () => {
    const { container } = render(
      wrap(<span>{highlight('Deploy do deploy DEPLOY', '#deploy')}</span>),
    );
    expect(marks(container)).toEqual(['Deploy', 'deploy', 'DEPLOY']);
    expect(container.textContent).toBe('Deploy do deploy DEPLOY');
  });
  it('A5: trata caracteres de regex como texto e devolve o texto puro sem consulta', () => {
    const { container } = render(
      wrap(
        <p>
          <span data-t="a">{highlight('custo (a.b*) e axb', '(a.b*)')}</span>
          <span data-t="b">{highlight('nada aqui', '   ')}</span>
        </p>,
      ),
    );
    const a = container.querySelector('[data-t="a"]') as HTMLElement;
    const b = container.querySelector('[data-t="b"]') as HTMLElement;
    expect(marks(a)).toEqual(['(a.b*)']);
    expect(marks(b)).toEqual([]);
    expect(b.textContent).toBe('nada aqui');
  });
});
