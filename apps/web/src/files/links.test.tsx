import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { Markdown, Mentions } from '../components/Markdown';
import { Harness, T } from '../testShell';
import { FileLinkContext } from './WorkspaceLinks';

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

describe('links de arquivo no chat', () => {
  it('texto simples: caminho do workspace vira link que abre no painel', () => {
    const open = mock((_p: string) => {});
    render(
      <Harness shell={false}>
        <FileLinkContext.Provider value={open}>
          <p>
            <Mentions text="Salvei em workspace/docs/spec.md e avise @yardie" />
          </p>
        </FileLinkContext.Provider>
      </Harness>,
    );
    const a = screen.getByRole('link', { name: 'workspace/docs/spec.md' });
    expect(a.getAttribute('href')).toBe(
      '/files?root=workspace&file=docs%2Fspec.md',
    );
    expect(a.getAttribute('title')).toBe(T('filesOpenLink'));
    fireEvent.click(a);
    expect(open).toHaveBeenCalledWith('docs/spec.md');
    expect(screen.getByText('@yardie').className).toContain('ay-mention');
  });
  it('markdown: no texto e em código inline; sem contexto o link continua navegável', () => {
    render(
      <Harness shell={false}>
        <Markdown text={'Veja workspace/README.md e `workspace/a/b.txt`'} />
      </Harness>,
    );
    expect(
      screen.getByRole('link', { name: 'workspace/README.md' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'workspace/a/b.txt' }).closest('code'),
    ).not.toBeNull();
  });
  it('link externo do markdown continua abrindo em nova aba', () => {
    render(
      <Harness shell={false}>
        <Markdown text="[x](https://a.com/workspace/a.md)" />
      </Harness>,
    );
    expect(screen.getByRole('link', { name: 'x' }).getAttribute('target')).toBe(
      '_blank',
    );
  });
});
