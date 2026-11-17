import type { ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** Realça @menção em texto simples (mensagens de pessoa e dentro do markdown do agente). */
export function Mentions({ text }: { text: string }) {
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

/** Corpo de mensagem de agente: markdown (GFM), sem HTML bruto, links em nova aba. */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="ay-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          a: ({ node: _node, children, ...props }) => (
            <a {...props} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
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
