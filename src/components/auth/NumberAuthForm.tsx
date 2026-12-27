import { Actions, AppButton } from '@/components/app/ui';
import { t } from '@/lib/language';

interface NumberAuthFormProps {
  onSubmit: (code: string) => Promise<void>;
  isLoading: boolean;
  onBack: () => void;
}

export const NumberAuthForm = ({ onBack }: NumberAuthFormProps) => (
  <>
    <div role="status">
      <h2>{t('Number authentication unavailable')}</h2>
      <p className="mt-1">{t('Sign in with your email and password.')}</p>
    </div>
    <Actions><AppButton onClick={onBack}>{t('Back to sign in')}</AppButton></Actions>
  </>
);
