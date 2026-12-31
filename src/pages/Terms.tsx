import { useNavigate } from 'react-router-dom';
import { Screen } from '@/components/app/ui';
import { SupportAddress } from '@/components/app/SupportAddress';
import { useAuth } from '@/contexts/AuthContext';
import { goBackOr } from '@/lib/go-back';
import { dateText, t } from '@/lib/language';
import { TERMS } from '@/lib/terms';

/** Open to everyone, also signed out. */
const Terms = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  if (!TERMS) return null;
  return (
    <Screen title={t('Our terms')} sub={t('Version from {date}', { date: dateText(new Date(`${TERMS.version}T12:00:00`), 'day') })}
      onBack={() => goBackOr(navigate, user ? '/profile' : '/welcome')}>
      {TERMS.parts.map(([title, text]) => <section key={title} className="mt-5 first:mt-0"><h2>{t(title)}</h2><p className="mt-1">{t(text)}</p></section>)}
      <SupportAddress />
    </Screen>
  );
};

export default Terms;
