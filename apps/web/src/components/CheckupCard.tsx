import { useTranslation } from 'react-i18next';
import type { MessageDTO } from '../chat/types';
import { Tag } from './../ui/Tag';
import { Markdown } from './Markdown';

/** Resumo periódico do acompanhamento "check-ups" (mensagem `system` + `metadata.checkup`, R12). */
export function CheckupCard({
  message,
  intervalMinutes,
}: {
  message: MessageDTO;
  intervalMinutes: number;
}) {
  const { t } = useTranslation();
  return (
    <section
      className="ay-card ay-checkup"
      aria-label={t('checkupBadge', { n: intervalMinutes })}
    >
      <div className="ay-checkup-hd">
        <span aria-hidden="true">⏱</span>
        <Tag tone="info">{t('checkupBadge', { n: intervalMinutes })}</Tag>
        {message.createdAt && (
          <time dateTime={message.createdAt}>
            {new Date(message.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </time>
        )}
      </div>
      <Markdown text={message.body} />
    </section>
  );
}
