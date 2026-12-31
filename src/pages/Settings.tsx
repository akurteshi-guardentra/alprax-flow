import { AtSign, Banknote, Bell, Bot, ChevronRight, FileDown, Globe, HelpCircle, Lock, LogOut, ShieldAlert, Shuffle, User, Users, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { nextLook, useMe } from '@/components/app/scenery/looks';
import { AppButton, Avatar, Line, RoundIcon, Screen } from '@/components/app/ui';
import { useAuth } from '@/contexts/AuthContext';
import { useNotices } from '@/hooks/useNotices';
import { useReviewAccess } from '@/hooks/usePaymentReview';
import { useUsername } from '@/hooks/useUsername';
import { assistantsSite } from '@/lib/assistants';
import { t, type Text } from '@/lib/language';
import { realMoneyKey } from '@/services/real-money/config';

const rows: { icon: LucideIcon; to: string; title: Text; detail: Text }[] = [
  { icon: AtSign, to: '/profile/username', title: 'Your username', detail: 'So people can find you' },
  { icon: User, to: '/profile/details', title: 'Your details', detail: 'Name and phone number' },
  { icon: Users, to: '/contacts', title: 'Your people', detail: 'Everyone you saved' },
  { icon: Lock, to: '/profile/safety', title: 'Sign-in and safety', detail: 'Password, sign-in codes, ID check' },
  { icon: Bell, to: '/profile/notifications', title: 'Notifications', detail: 'When money arrives' },
  { icon: Globe, to: '/profile/country', title: 'Country and language', detail: 'Where you live' },
  { icon: FileDown, to: '/profile/data', title: 'Your data and account', detail: 'Download it, or close your account' },
  { icon: HelpCircle, to: '/help', title: 'Help', detail: 'Find a transfer, or write to us' },
];

const review: (typeof rows)[number] = { icon: ShieldAlert, to: '/review-payments', title: 'Payments to check', detail: 'Only for reviewers' };

const realMoney: (typeof rows)[number] = { icon: Banknote, to: '/real-money', title: 'Real-money test', detail: 'Only for two accounts of the owner' };

const assistants: (typeof rows)[number] = { icon: Bot, to: '/profile/assistants', title: 'AI assistants', detail: 'Let Claude or ChatGPT read your account' };

/** The Profile tab: everything about your account in one list. */
const Settings = () => {
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const { look } = useMe();
  const { username } = useUsername();
  const unread = useNotices().known?.unread ?? 0;
  const now = (to: string) => to === '/profile/username' && username ? `@${username}` : to === '/profile/notifications' && unread > 0 ? t('{count} new', { count: unread }) : null;
  const { access } = useReviewAccess();
  const shown = [...rows, ...(assistantsSite ? [assistants] : []), ...(access === 'ok' || access === 'code_needed' ? [review] : []), ...(realMoneyKey ? [realMoney] : [])];
  const first: unknown = user?.user_metadata?.first_name, last: unknown = user?.user_metadata?.last_name;
  const name = [first, last].filter(part => typeof part === 'string' && part).join(' ');
  return (
    <Screen nav view="profile" name={t('Profile')} title={name || t('Your account')} sub={user?.email}
      hero={<button type="button" onClick={nextLook} className="ax-chip mt-4"><Shuffle aria-hidden className="h-[18px] w-[18px]" />{t('Change your look')}</button>}>
      <div className="mb-1 flex items-center justify-between gap-3"><h2>{t('Your account')}</h2><Avatar small look={look} /></div>
      <ul>
        {shown.map(({ icon, to, title, detail }) => (
          <li key={to}>
            <button type="button" className="ax-row" onClick={() => navigate(to)}>
              <Line lead={<RoundIcon icon={icon} />} title={t(title)} detail={now(to) ?? t(detail)} end={<ChevronRight aria-hidden className="h-5 w-5 text-app-muted" />} />
            </button>
          </li>
        ))}
      </ul>
      <AppButton tone="secondary" className="mt-4" onClick={() => void signOut()}><LogOut aria-hidden className="h-5 w-5" />{t('Sign out')}</AppButton>
    </Screen>
  );
};

export default Settings;
