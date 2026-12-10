import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const ACCESSIBILITY =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';
const SCREEN =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';

/** Assistente do runner no Mac: só explica; nunca concede (R14). */
export function BrowserDesktopGuide({
  hostApp,
  onRecheck,
  onClose,
}: {
  hostApp?: string | undefined;
  onRecheck?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal title={t('bdGuideTitle')} onClose={onClose}>
      <p className="ay-panel-hint">{t('bdGuideIntro')}</p>
      <b>{t('bdGuideStep1')}</b>
      <pre className="ay-bd-pre">runner browser-install</pre>
      <b>{t('bdGuideStep2')}</b>
      <p className="ay-panel-hint">
        {t('bdGuideHostNote')}
        {hostApp && (
          <>
            {' '}
            {t('bdGuideHostApp')} <code>{hostApp}</code>
          </>
        )}
      </p>
      <ol className="ay-bd-steps">
        <li>{t('bdGuideA')}</li>
        <li>{t('bdGuideB')}</li>
        <li>{t('bdGuideC')}</li>
        <li>{t('bdGuideD')}</li>
      </ol>
      <div className="ay-bd-row">
        <a className="ay-btn secondary sm" href={ACCESSIBILITY}>
          {t('bdOpenAccessibility')}
        </a>
        <a className="ay-btn secondary sm" href={SCREEN}>
          {t('bdOpenScreen')}
        </a>
      </div>
      <div className="ay-modal-actions">
        <Button variant="ghost" onClick={onClose}>
          {t('close')}
        </Button>
        {onRecheck && (
          <Button
            variant="primary"
            onClick={() => {
              onRecheck();
              onClose();
            }}
          >
            {t('bdRecheck')}
          </Button>
        )}
      </div>
    </Modal>
  );
}
