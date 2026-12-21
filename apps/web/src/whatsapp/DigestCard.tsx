import { useQuery } from '@tanstack/react-query';
import { MessageCircle } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Tag } from '../ui/Tag';
import { whatsappKeys } from './model';
import type { WhatsappApi } from './types';

/**
 * WhatsApp · fatia 3 (GUI-55, R8): cartão "WhatsApp hoje" no "Meu dia", só para o dono e só depois
 * da hora do resumo. Sem WhatsApp configurado, ou fora da hora, não aparece.
 */
export function WhatsappDigestCard({
  api,
  orgId,
  onNavigate,
}: {
  api: WhatsappApi;
  orgId: string;
  onNavigate: (href: string) => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const digest = useQuery({
    queryKey: whatsappKeys.digest(orgId),
    queryFn: () => api.digest(orgId),
    retry: false,
  });
  const data = digest.data;
  if (!data?.ready || data.totals.conversations === 0) return null;
  const top = data.conversations.slice(0, 5);
  return (
    <section
      className="ay-myday-sec wa-digest"
      aria-labelledby={titleId}
      data-section="whatsapp"
    >
      <div className="ay-myday-hrow">
        <h3 id={titleId} className="ay-myday-h">
          <MessageCircle aria-hidden="true" size={16} />{' '}
          {t('whatsappDigestTitle')}
        </h3>
        {data.totals.needsYou > 0 && (
          <span className="ay-myday-count">{data.totals.needsYou}</span>
        )}
      </div>
      <p className="ay-myday-note">
        {t('whatsappDigestLead', {
          conversations: data.totals.conversations,
          received: data.totals.received,
          sent: data.totals.sent,
        })}
      </p>
      <ul className="wa-digest-list">
        {top.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              className="ay-myday-link"
              onClick={() =>
                onNavigate(`/whatsapp?c=${encodeURIComponent(c.id)}`)
              }
            >
              {c.title}
            </button>
            <span className="ay-myday-sub">
              {t('whatsappDigestCounts', {
                received: c.received,
                sent: c.sent,
              })}
            </span>
            {c.unanswered && !c.isGroup && (
              <Tag tone="warn">{t('whatsappDigestUnanswered')}</Tag>
            )}
            {c.attention.slice(0, 2).map((a) => (
              <p key={a.messageId} className="wa-digest-quote">
                {a.reasons.map((r) => t(`whatsappAttention_${r}`)).join(' · ')}:
                “{a.preview}”
              </p>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
