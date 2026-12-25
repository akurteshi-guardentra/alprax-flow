import { useState } from 'react';
import { ChevronDown, ChevronRight, HelpCircle, Lock, Send } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Line, Note, RoundIcon, Screen } from '@/components/app/ui';

const answers = [
  { icon: Lock, title: "I can't sign in", detail: 'Password and sign-in codes', text: 'Choose "Forgot your password?" on the sign-in screen and we\'ll email you a link. If you use sign-in codes, open your sign-in app and type the newest one.' },
  { icon: HelpCircle, title: 'Something looks wrong', detail: 'With your account or a transfer', text: "You can't message us from the app yet. While Alprax is a preview, all money in it is test money with no real value. If a transfer still says it's being checked, please don't send it again." },
];

const Help = () => {
  const navigate = useNavigate();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Screen nav title="How can we help?" onBack={() => navigate('/profile')}>
      <button type="button" className="ax-row" onClick={() => navigate('/history')}>
        <Line lead={<RoundIcon icon={Send} />} title="Where is my money?" detail="Find a transfer" end={<ChevronRight aria-hidden className="h-5 w-5 text-app-muted" />} />
      </button>
      {answers.map(({ icon, title, detail, text }) => (
        <div key={title}>
          <button type="button" aria-expanded={open === title} className="ax-row" onClick={() => setOpen(open === title ? null : title)}>
            <Line lead={<RoundIcon icon={icon} />} title={title} detail={detail} end={<ChevronDown aria-hidden className={`h-5 w-5 text-app-muted ${open === title ? 'rotate-180' : ''}`} />} />
          </button>
          {open === title && <Note className="mb-2 mt-1">{text}</Note>}
        </div>
      ))}
    </Screen>
  );
};

export default Help;
