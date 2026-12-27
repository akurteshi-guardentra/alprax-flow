import { useNavigate } from 'react-router-dom';
import { Actions, AppButton, Screen } from '@/components/app/ui';
import { t } from '@/lib/language';

const Setup2FA = () => {
  const navigate = useNavigate();
  return (
    <Screen title={t("Sign-in codes aren't open yet")} onBack={() => navigate(-1)}>
      <p role="status">{t("Soon you'll be able to ask for a code from an app on your phone each time you sign in. You can't set it up from this screen yet.")}</p>
      <Actions><AppButton disabled>{t('Not open yet')}</AppButton></Actions>
    </Screen>
  );
};

export default Setup2FA;
