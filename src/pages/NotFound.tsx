import { useNavigate } from 'react-router-dom';
import { Actions, AppButton, Screen } from '@/components/app/ui';

const NotFound = () => {
  const navigate = useNavigate();
  return (
    <Screen title="We can't find this page">
      <p>It may have moved, or the link may be incomplete.</p>
      <Actions>
        <AppButton onClick={() => navigate('/dashboard')}>Go to Home</AppButton>
        <AppButton tone="secondary" onClick={() => navigate(-1)}>Go back</AppButton>
      </Actions>
    </Screen>
  );
};

export default NotFound;
