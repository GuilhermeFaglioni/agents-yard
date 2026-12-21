import type { ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { linkifyPaths } from '../files/WorkspaceLinks';

const mentionParts = (text: string) => {
  const parts = text.split(/(@[a-z0-9_]+)/i);
  return (
    <>
      {parts.map((p, i) =>
        /^@[a-z0-9_]+$/i.test(p) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: partes estáticas do texto
          <span key={i} className="ay-mention">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </>
  );
};

/** Realça @menção e converte caminhos do workspace em links (mensagens de pessoa e markdown do agente). */
export function Mentions({ text }: { text: string }) {
  return <>{linkifyPaths(text, mentionParts)}</>;
}

const withMentions = (children: ReactNode): ReactNode =>
  Array.isArray(children) ? (
    children.map((c, i) =>
      typeof c === 'string' ? (
        // biome-ignore lint/suspicious/noArrayIndexKey: filhos estáticos
        <Mentions key={i} text={c} />
      ) : (
        c
      ),
    )
  ) : typeof children === 'string' ? (
    <Mentions text={children} />
  ) : (
    children
  );

const isAppLink = (href: string | undefined) =>
  !!href && href.startsWith('/') && !href.startsWith('//');

/** Corpo de mensagem de agente: markdown (GFM), sem HTML bruto, links em nova aba. */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="ay-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          // Link do próprio app (ex.: rascunho de workflow, GUI-61) abre na mesma aba.
          a: ({ node: _node, children, ...props }) =>
            isAppLink(props.href) ? (
              <a {...props}>{children}</a>
            ) : (
              <a {...props} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            ),
          code: ({ node: _node, className, children, ...props }) => (
            <code className={className} {...props}>
              {!className && typeof children === 'string'
                ? linkifyPaths(children, (x) => x)
                : children}
            </code>
          ),
          p: ({ node: _node, children }) => <p>{withMentions(children)}</p>,
          li: ({ node: _node, children, ...props }) => (
            <li {...props}>{withMentions(children)}</li>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
