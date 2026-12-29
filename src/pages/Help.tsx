import { useState } from 'react';
import { ChevronDown, ChevronRight, HelpCircle, Lock, MessageCircle, Send, ShieldCheck, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { SupportAddress } from '@/components/app/SupportAddress';
import { Line, Note, RoundIcon, Screen } from '@/components/app/ui';
import { useAuth } from '@/contexts/AuthContext';
import { t, type Text } from '@/lib/language';

const answers: { icon: LucideIcon; title: Text; detail: Text; text: Text }[] = [
  { icon: Lock, title: "I can't sign in", detail: 'Password and sign-in codes', text: 'Choose "Forgot your password?" on the sign-in screen and we\'ll email you a link. If you use sign-in codes, open your sign-in app and type the newest one.' },
  { icon: HelpCircle, title: 'Something looks wrong', detail: 'With your account or a transfer', text: "While Alprax is a preview, all money in it is test money with no real value. If a transfer still says it's being checked, please don't send it again. For anything else, sign in and write to us here." },
];

const Help = () => {
  const navigate = useNavigate();
  // Someone who can't sign in needs this page too.
  const { user } = useAuth();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Screen nav={!!user} title={t('How can we help?')} onBack={() => navigate(user ? '/profile' : '/login')}>
      {user && <button type="button" className="ax-row" onClick={() => navigate('/history')}>
        <Line lead={<RoundIcon icon={Send} />} title={t('Where is my money?')} detail={t('Find a transfer')} end={<ChevronRight aria-hidden className="h-5 w-5 text-app-muted" />} />
      </button>}
      {answers.map(({ icon, title, detail, text }) => (
        <div key={title}>
          <button type="button" aria-expanded={open === title} className="ax-row" onClick={() => setOpen(open === title ? null : title)}>
            <Line lead={<RoundIcon icon={icon} />} title={t(title)} detail={t(detail)} end={<ChevronDown aria-hidden className={`h-5 w-5 text-app-muted ${open === title ? 'rotate-180' : ''}`} />} />
          </button>
          {open === title && <Note className="mb-2 mt-1">{t(text)}</Note>}
        </div>
      ))}
      {user && <button type="button" className="ax-row" onClick={() => navigate('/help/write')}>
        <Line lead={<RoundIcon icon={MessageCircle} />} title={t('Write to us')} detail={t('Ask us, and find our answers')} end={<ChevronRight aria-hidden className="h-5 w-5 text-app-muted" />} />
      </button>}
      <button type="button" className="ax-row" onClick={() => navigate('/privacy')}>
        <Line lead={<RoundIcon icon={ShieldCheck} />} title={t('Your privacy')} detail={t('What we keep about you')} end={<ChevronRight aria-hidden className="h-5 w-5 text-app-muted" />} />
      </button>
      <SupportAddress />
    </Screen>
  );
};

export default Help;
