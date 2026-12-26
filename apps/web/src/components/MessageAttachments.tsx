import { Download, FileText } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AttachmentDTO } from '../chat/types';
import { formatSize } from '../files/FileTree';
import { Modal } from '../ui/Modal';

/** Largura da miniatura: cabe em 320×240 sem ampliar; sem dimensões (ainda enviando), 160. */
const thumbWidth = ({ width, height }: AttachmentDTO) =>
  width && height ? Math.min(320, width, (240 * width) / height) : 160;

/** Passo 15 · 03: imagens em miniatura (abrem em modal) e PDFs em cartão (abrem em outra aba). */
export function MessageAttachments({
  attachments,
  orgId,
  channelId,
}: {
  attachments: AttachmentDTO[];
  orgId: string;
  channelId: string;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState<AttachmentDTO | null>(null);
  const href = (a: AttachmentDTO) =>
    a.url ?? `/api/orgs/${orgId}/channels/${channelId}/attachments/${a.id}`;
  return (
    <div className="ay-atts">
      {attachments.map((a) =>
        a.mediaType === 'application/pdf' ? (
          <a
            key={a.id}
            className="ay-att-file"
            // antes de o servidor confirmar ainda não há o que abrir
            href={a.id.startsWith('local-') ? undefined : href(a)}
            target="_blank"
            rel="noreferrer"
          >
            <span className="ay-att-thumb" aria-hidden="true">
              <FileText size={18} />
            </span>
            <span className="ay-att-text">
              <b>{a.name}</b>
              <small>
                {t('attachPdf')} · {formatSize(a.size, i18n.language)}
              </small>
            </span>
          </a>
        ) : (
          <button
            key={a.id}
            type="button"
            className="ay-att-image"
            style={{ width: thumbWidth(a) }}
            aria-label={t('attachOpen', { name: a.name })}
            onClick={() => setOpen(a)}
          >
            <img
              src={href(a)}
              alt=""
              loading="lazy"
              width={a.width ?? undefined}
              height={a.height ?? undefined}
            />
          </button>
        ),
      )}
      {open && (
        <Modal
          title={open.name}
          size="wide"
          className="ay-att-modal"
          onClose={() => setOpen(null)}
        >
          <img src={href(open)} alt={open.name} />
          <a className="ay-btn ghost" href={href(open)} download={open.name}>
            <Download size={16} aria-hidden="true" /> {t('attachDownload')}
          </a>
        </Modal>
      )}
    </div>
  );
}
