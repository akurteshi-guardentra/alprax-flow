import { useNavigate } from 'react-router-dom';
import { Actions, AppButton, Screen } from '@/components/app/ui';
import { t } from '@/lib/language';

const NotFound = () => {
  const navigate = useNavigate();
  return (
    <Screen title={t("We can't find this page")}>
      <p>{t('It may have moved, or the link may be incomplete.')}</p>
      <Actions>
        <AppButton onClick={() => navigate('/dashboard')}>{t('Go to Home')}</AppButton>
        <AppButton tone="secondary" onClick={() => navigate(-1)}>{t('Go back')}</AppButton>
      </Actions>
    </Screen>
  );
};

export default NotFound;
