import { useNavigate } from 'react-router-dom';
import { Actions, AppButton, Line, Screen, StepNumber } from '@/components/app/ui';
import { SupportAddress } from '@/components/app/SupportAddress';
import { useAuth } from '@/contexts/AuthContext';
import { goBackOr } from '@/lib/go-back';
import { t } from '@/lib/language';
import { withNext } from '@/lib/next-redirect';

/** Google asks for a page where people can close their account without the app. It works in any browser. */
const DeleteAccount = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const steps = [
    t('Sign in to Alprax, here or in the app'),
    t('Open your profile, then {name}', { name: t('Your data and account') }),
    t('Choose {name}', { name: t('Close my account') }),
  ];
  return (
    <Screen nav={!!user} title={t('Close your Alprax account')} onBack={() => goBackOr(navigate, user ? '/profile' : '/welcome')}>
      <ol>{steps.map((step, index) => <li key={step} className="ax-row"><Line lead={<StepNumber>{index + 1}</StepNumber>} title={step} /></li>)}</ol>
      <p className="mt-4">{t('First send any money you still have to someone else. We close accounts by hand, within one month at the latest, and delete your details then.')}</p>
      <p className="mt-2">{t("We may have to keep records of past payments. Payments on the public Stellar network can't be deleted.")}</p>
      <SupportAddress />
      <Actions>
        <AppButton onClick={() => navigate(user ? '/profile/data' : withNext('/login', '/profile/data'))}>{user ? t('Your data and account') : t('Sign in')}</AppButton>
      </Actions>
    </Screen>
  );
};

export default DeleteAccount;
