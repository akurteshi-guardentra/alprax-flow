import { AppButton } from '@/components/app/ui';

interface NumberAuthFormProps {
  onSubmit: (code: string) => Promise<void>;
  isLoading: boolean;
  onBack: () => void;
}

export const NumberAuthForm = ({ onBack }: NumberAuthFormProps) => (
  <div className="flex flex-1 flex-col justify-between gap-8">
    <div role="status">
      <h2 className="text-lg font-semibold">Number authentication unavailable</h2>
      <p className="mt-1 text-app-muted">Sign in with your email and password.</p>
    </div>
    <AppButton onClick={onBack}>Back to login options</AppButton>
  </div>
);
