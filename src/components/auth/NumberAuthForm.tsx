import { Actions, AppButton } from '@/components/app/ui';

interface NumberAuthFormProps {
  onSubmit: (code: string) => Promise<void>;
  isLoading: boolean;
  onBack: () => void;
}

export const NumberAuthForm = ({ onBack }: NumberAuthFormProps) => (
  <>
    <div role="status">
      <h2>Number authentication unavailable</h2>
      <p className="mt-1">Sign in with your email and password.</p>
    </div>
    <Actions><AppButton onClick={onBack}>Back to login options</AppButton></Actions>
  </>
);
