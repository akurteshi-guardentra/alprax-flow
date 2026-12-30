import { useNavigate } from 'react-router-dom';
import { useSendingBlock } from '@/hooks/useSendingBlock';
import { t, type Text } from '@/lib/language';
import { formatMoney } from '@/lib/transfer-display';
import { Note, TextLink } from './ui';

/**
 * Tells someone that they can't send. A person whose payments are paused must not
 * learn why: the reason may be a money-laundering review.
 */
export function SendingBlock({ reason, cents, className }: { reason: string; /** The most they can send, for a limit. */ cents?: number; className?: string }) {
  const navigate = useNavigate();
  if (reason === 'identity') return (
    <Note role="status" className={className} title={t('Check your ID first')}>
      {t('You can send money once your ID check has passed.')}{' '}
      <TextLink onClick={() => navigate('/kyc')}>{t('Go to the ID check')}</TextLink>
    </Note>
  );
  const most = cents === undefined ? '' : formatMoney(cents / 100, 'EUR');
  const say = (title: Text, text: string) => <Note role="status" className={className} title={t(title)}>{text}</Note>;
  if (reason === 'payment-limit') return say("That's more than you can send at once", most ? t('You can send up to {amount} at a time.', { amount: most }) : t('Go back and choose a smaller amount.'));
  if (reason === 'day-limit') return say("That's more than you can send today", cents === 0 ? t('You have reached the limit for today. Try again tomorrow.')
    : most ? t('You can still send {amount} today.', { amount: most }) : t('Go back and choose a smaller amount.'));
  if (reason === 'stopped') return say('Sending is paused for everyone', t('Nothing was sent. Your money is safe. Please try again later.'));
  if (reason === 'waiting') return say('Not sent yet', t('An earlier payment is still being checked, so this one was not sent. Try again in about 6 minutes.'));
  if (reason === 'retry') return say("It wasn't sent", t('Your money is still in your account. You can try again.'));
  if (reason === 'already-paid') return say('This bill is already paid', t('There is nothing more to do.'));
  if (reason === 'too-old') return say('Please look the bill up again', t('The amount may have changed. Nothing was sent.'));
  if (reason === 'not-here') return say("You can't pay this bill here", t('Bills are shown only for some countries.'));
  if (reason === 'too-little') return say("That's more than you can send", t('Go back and choose a smaller amount.'));
  if (reason === 'cannot-receive') return say("They can't get money yet", t('Ask them to open Alprax and finish setting up.'));
  if (reason === 'not-open') return (
    <Note role="status" className={className} title={t("Your account isn't ready to hold money yet.")}>
      <TextLink onClick={() => navigate('/dashboard')}>{t('Finish setting up')}</TextLink>
    </Note>
  );
  return <Note role="status" className={className} title={t("You can't send money right now")}>{t('Nothing was sent. Please contact us if you need help.')}</Note>;
}

/** The same at the start of sending, shown only to someone who can't. */
export function SendingNotice() {
  const reason = useSendingBlock();
  return reason && <SendingBlock reason={reason} className="mb-4" />;
}
