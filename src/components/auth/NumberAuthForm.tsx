import { Button } from "@/components/ui/button";

interface NumberAuthFormProps {
  onSubmit: (code: string) => Promise<void>;
  isLoading: boolean;
  onBack: () => void;
}

export const NumberAuthForm = ({ onBack }: NumberAuthFormProps) => (
  <div className="space-y-6 text-center">
    <div role="status">
      <h2 className="text-3xl font-bold text-white">Number authentication unavailable</h2>
      <p className="text-white/60 mt-2">Sign in with your email and password.</p>
    </div>
    <Button type="button" onClick={onBack} className="w-full">
      Back to login options
    </Button>
  </div>
);
