import { useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, Check, ChevronRight, Lock, MessageCircle, ReceiptText, Undo2, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Actions, AppButton, Line, RoundIcon, Screen } from '@/components/app/ui';
import { useNotices, type Notice, type NoticeKind, type SwitchedKind } from '@/hooks/useNotices';
import { dateText, t, type Text } from '@/lib/language';
import { phoneNotices, startPhoneNotices, stopPhoneNotices, type PhoneNotices } from '@/lib/phone-notices';

const looks: Record<NoticeKind, { icon: LucideIcon; to: string; title: (person: string | null) => string }> = {
  arrived: { icon: ArrowDownLeft, to: '/history', title: person => person ? t('{name} sent you money', { name: person }) : t('Someone sent you money') },
  delivered: { icon: Check, to: '/history', title: person => person ? t('{name} got your money', { name: person }) : t('Your money arrived') },
  sign_in: { icon: Lock, to: '/profile/safety', title: () => t('New sign-in to your account') },
  bill_paid: { icon: ReceiptText, to: '/bills', title: name => name ? t('Paid: {bill}', { bill: name }) : t('Your bill is paid') },
  bill_returned: { icon: Undo2, to: '/bills', title: name => name ? t('Money returned: {bill}', { bill: name }) : t('The money for your bill is back') },
  answer: { icon: MessageCircle, to: '/help/write', title: () => t('We answered your message') },
};
const switches: [SwitchedKind, Text, Text][] = [
  ['arrived', 'Money arrives', 'When someone sends you money'],
  ['delivered', 'Money delivered', 'When the other person has it'],
];

function NoticeRow({ notice, onOpen }: { notice: Notice; onOpen: (to: string) => void }) {
  const { icon, to, title } = looks[notice.kind];
  const when = dateText(new Date(notice.at), 'time');
  return (
    <button type="button" className="ax-row" onClick={() => onOpen(to)}>
      <Line lead={<RoundIcon icon={icon} />} title={title(notice.person)} detail={notice.kind === 'sign_in' ? t("{time}. Wasn't you? Sign out everywhere.", { time: when }) : when}
        end={<span className="flex items-center gap-2">{notice.new && <b className="rounded-full bg-app-soft px-2.5 py-0.5 text-sm">{t('New')}</b>}<ChevronRight aria-hidden className="h-5 w-5 text-app-muted" /></span>} />
    </button>
  );
}

/** Notices on this phone or computer while Alprax is closed. Shows nothing where that isn't possible. */
function OnThisDevice() {
  const [state, setState] = useState<PhoneNotices>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let here = true;
    phoneNotices().then(now => { if (here) setState(now); }, () => {});
    return () => { here = false; };
  }, []);
  if (!state) return null;
  const on = state === 'on';
  const change = async () => {
    setBusy(true);
    try { setState(await (on ? stopPhoneNotices() : startPhoneNotices())); }
    catch { toast.error(t("That couldn't be saved. Please try again.")); }
    finally { setBusy(false); }
  };
  return <>
    <h2 className="mb-1 mt-6">{t('On this device')}</h2>
    {state === 'blocked' ? <p>{t('Notifications from Alprax are blocked here. Allow them in the settings of your phone or browser.')}</p>
      : state === 'install' ? <p>{t('On an iPhone, first add Alprax to your Home Screen: tap Share, then "Add to Home Screen". Open it there and come back to this page.')}</p>
      : <div className="flex items-center gap-3.5 py-2.5">
        <Line lead={null} title={t('Also when Alprax is closed')} detail={t('A short message, without names or amounts')}
          end={<button type="button" role="switch" aria-checked={on} aria-label={t('Also when Alprax is closed')} disabled={busy} className="ax-switch" onClick={() => void change()} />} />
      </div>}
  </>;
}

const Notifications = () => {
  const navigate = useNavigate();
  const { known, failed, refresh, markRead, switchKind } = useNotices();
  const [saving, setSaving] = useState<SwitchedKind | null>(null);
  const newest = known?.notices[0], seen = useRef<string | null>(null);

  useEffect(() => {
    if (!newest?.new || seen.current === newest.at) return;
    seen.current = newest.at;
    void markRead(newest.at);
  }, [newest, markRead]);

  const change = async (kind: SwitchedKind, on: boolean) => {
    if (saving) return;
    setSaving(kind);
    try { await switchKind(kind, on); }
    catch { toast.error(t("That couldn't be saved. Please try again.")); }
    finally { setSaving(null); }
  };

  return (
    <Screen nav title={t('Notifications')} onBack={() => navigate('/profile')}>
      {failed ? <>
        <p role="alert">{t("We can't show your notifications right now.")}</p>
        <Actions><AppButton onClick={() => void refresh()}>{t('Try again')}</AppButton></Actions>
      </> : !known ? <p role="status">{t('Loading your notifications…')}</p> : <>
        {known.notices.length === 0 ? <p className="py-2 text-app-muted">{t('Nothing yet. We tell you here when money arrives.')}</p>
          : <ul>{known.notices.map(notice => <li key={notice.id}><NoticeRow notice={notice} onOpen={navigate} /></li>)}</ul>}
        <h2 className="mb-1 mt-6">{t('Tell me when')}</h2>
        <ul>
          {switches.map(([kind, title, detail]) => {
            const on = !known.off.includes(kind);
            return (
              <li key={kind} className="flex items-center gap-3.5 py-2.5">
                <Line lead={null} title={t(title)} detail={t(detail)} end={<button type="button" role="switch" aria-checked={on} aria-label={t(title)} disabled={saving === kind} className="ax-switch" onClick={() => void change(kind, !on)} />} />
              </li>
            );
          })}
        </ul>
        <p className="pt-2 text-[15px] text-app-muted">{t('We always tell you about new sign-ins and answers to your messages.')}</p>
        {/* Last, because it appears a moment later and must not move what someone is about to tap. */}
        <OnThisDevice />
      </>}
    </Screen>
  );
};

export default Notifications;
