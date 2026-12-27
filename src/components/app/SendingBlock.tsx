import { useNavigate } from 'react-router-dom';
import { useSendingBlock } from '@/hooks/useSendingBlock';
import { t } from '@/lib/language';
import { Note, TextLink } from './ui';

/**
 * Tells someone that they can't send. A person whose payments are paused must not
 * learn why: the reason may be a money-laundering review.
 */
export function SendingBlock({ reason, className }: { reason: string; className?: string }) {
  const navigate = useNavigate();
  if (reason === 'identity') return (
    <Note role="status" className={className} title={t('Check your ID first')}>
      {t('You can send money once your ID check has passed.')}{' '}
      <TextLink onClick={() => navigate('/kyc')}>{t('Go to the ID check')}</TextLink>
    </Note>
  );
  return <Note role="status" className={className} title={t("You can't send money right now")}>{t('Nothing was sent. Please contact us if you need help.')}</Note>;
}

/** The same at the start of sending, shown only to someone who can't. */
export function SendingNotice() {
  const reason = useSendingBlock();
  return reason && <SendingBlock reason={reason} className="mb-4" />;
}
